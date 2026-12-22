/**
 * 信息类 MG 解说模板 · 真·端到端冒烟（2026-12-22 · Fotor「代码成片」融入）。
 *
 * 证明 skill_mg_explainer 的可照抄 renderAt 模板（数字卡片 / 进度环）真能在言智 code_video_render 出片，
 * 且零件级改稿（@@VALUE@@ → 改数值）只动一个场景文件、重渲后仍产出有效 MP4。断言走 WebCodecs 主路径、非截图降级。
 *
 * 依赖：本机 Chrome + 可用 ffmpeg；缺任一则 skip（对齐 huashu-motion-render-at-smoke.test.ts）。YZ_CODE_VIDEO_E2E=0 强制跳过。
 */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { renderCodeVideo, resolveChrome } from '../src/services/code-video-renderer';
import { validateCodeVideoProject } from '@yan-zhi/shared/code-video';
import { applySceneParts, extractSceneParts } from '@yan-zhi/shared';

// 数字卡片（含零件占位 @@VALUE@@）—— 自包含 renderAt（ease/clamp01 内联）。
const SCENE_CARD = [
  'const c=document.getElementById("c"),x=c.getContext("2d");',
  'function ease(p){return 1-Math.pow(1-p,3);} function clamp01(v){return v<0?0:v>1?1:v;}',
  'window.TOTAL=2;window.ready=false;',
  'window.renderAt=function(t){var W=c.width,H=c.height;x.fillStyle="#0a0e1a";x.fillRect(0,0,W,H);',
  '  var p=ease(clamp01(t/1.2));var v=@@VALUE@@;var val=Math.round(v*p);',
  '  var bw=W*0.5,bh=H*0.34,bx=(W-bw)/2,by=(H-bh)/2;x.globalAlpha=p;',
  '  x.fillStyle="#111a2e";x.fillRect(bx,by,bw,bh);x.strokeStyle="#f97316";x.lineWidth=4;x.strokeRect(bx,by,bw,bh);',
  '  x.fillStyle="#fff";x.textAlign="center";x.textBaseline="middle";x.font=(bh*0.5|0)+"px sans-serif";',
  '  x.fillText(String(val),W/2,by+bh*0.42);x.globalAlpha=1;};',
  'window.ready=true;',
].join('\n');

// 进度环（百分比）—— 自包含。
const SCENE_RING = [
  'const c=document.getElementById("c"),x=c.getContext("2d");',
  'function ease(p){return 1-Math.pow(1-p,3);} function clamp01(v){return v<0?0:v>1?1:v;}',
  'window.TOTAL=1.5;window.ready=false;',
  'window.renderAt=function(t){var W=c.width,H=c.height;x.fillStyle="#0a0e1a";x.fillRect(0,0,W,H);',
  '  var p=ease(clamp01(t/1.4)),cx=W/2,cy=H/2,r=H*0.26;x.lineWidth=r*0.28;x.strokeStyle="#1e293b";',
  '  x.beginPath();x.arc(cx,cy,r,0,Math.PI*2);x.stroke();x.strokeStyle="#22c55e";x.lineCap="round";',
  '  x.beginPath();x.arc(cx,cy,r,-Math.PI/2,-Math.PI/2+Math.PI*2*p);x.stroke();',
  '  x.fillStyle="#fff";x.textAlign="center";x.textBaseline="middle";x.font=(r*0.7|0)+"px sans-serif";',
  '  x.fillText(Math.round(100*p)+"%",cx,cy);};',
  'window.ready=true;',
].join('\n');

function makeProject(cardJs: string): { dir: string; cleanup: () => void } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'yz-mg-smoke-'));
  fs.mkdirSync(path.join(dir, 'scenes'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'scenes', 'card.html'), cardJs, 'utf8');
  fs.writeFileSync(path.join(dir, 'scenes', 'ring.html'), SCENE_RING, 'utf8');
  return { dir, cleanup: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

function buildProject() {
  return validateCodeVideoProject({
    schemaVersion: 1, name: 'mg-smoke', resolution: '720p', fps: 24,
    scenes: [
      { id: 'card', file: 'scenes/card.html', durationSec: 2, transition: 'fade' },
      { id: 'ring', file: 'scenes/ring.html', durationSec: 1.5 },
    ],
  }).project!;
}

const enabled = process.env.YZ_CODE_VIDEO_E2E !== '0' && resolveChrome().ok;

describe.skipIf(!enabled)('MG 信息类模板 → code_video_render 真出片 + 零件改稿重渲', () => {
  it('模板带零件占位、填值后是合法 JS（extract/apply 纯函数）', () => {
    expect(extractSceneParts(SCENE_CARD)).toEqual(['VALUE']);
    const filled = applySceneParts(SCENE_CARD, { VALUE: '8240' });
    expect(filled).toContain('var v=8240;');
    expect(filled).not.toContain('@@VALUE@@');
  });

  it('数字卡片(8240) + 进度环合成 mp4（WebCodecs 主路径，无降级）', async () => {
    const { dir, cleanup } = makeProject(applySceneParts(SCENE_CARD, { VALUE: '8240' }));
    try {
      const work = path.join(dir, 'work');
      const outFile = path.join(dir, 'mg-out.mp4');
      fs.mkdirSync(work, { recursive: true });
      const result = await renderCodeVideo({ project: buildProject(), projectDir: dir, outFile, workDir: work });
      expect(result.errors).toEqual([]);
      expect(result.ok).toBe(true);
      expect(result.usedFallback ?? []).toEqual([]);
      expect(fs.existsSync(outFile)).toBe(true);
      expect(fs.statSync(outFile).size).toBeGreaterThan(2000);
    } finally { cleanup(); }
  }, 180000);

  it('★ 零件级改稿：只改 @@VALUE@@ 数值(8240→999)重渲，仍产出有效 mp4（改一字不重写整段）', async () => {
    const { dir, cleanup } = makeProject(applySceneParts(SCENE_CARD, { VALUE: '999' }));
    try {
      const work = path.join(dir, 'work2');
      const outFile = path.join(dir, 'mg-patched.mp4');
      fs.mkdirSync(work, { recursive: true });
      const result = await renderCodeVideo({ project: buildProject(), projectDir: dir, outFile, workDir: work });
      expect(result.ok).toBe(true);
      expect(fs.existsSync(outFile)).toBe(true);
      expect(fs.statSync(outFile).size).toBeGreaterThan(2000);
    } finally { cleanup(); }
  }, 180000);
});
