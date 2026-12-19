/**
 * huashu 代码艺术动画 · 原生 renderAt 冒烟（2026-12-19）。
 *
 * 证明「huashu 风格配方 → 言智 code_video_render」桥接契约真能出片：两个场景都用 huashu
 * 「材料层」手法（包豪斯纯几何构成 / 水墨晕染 + 会动的光），写成言智原生 renderAt(t) 页，
 * 走本机 Chrome + WebCodecs 编码 + ffmpeg concat 合成。断言落在 WebCodecs 首选路径、非降级。
 *
 * 依赖：本机 Chrome + 可用 ffmpeg；缺任一则 skip（对齐 code-video-e2e.test.ts）。YZ_CODE_VIDEO_E2E=0 强制跳过。
 */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { renderCodeVideo, resolveChrome } from '../src/services/code-video-renderer';
import { validateCodeVideoProject } from '@yan-zhi/shared/code-video';

// 场景文件 = 裸 JS：渲染器 buildSceneHostHtml 负责套 `<canvas id="c">` 与 `<script>`，
// 并在使用前把 canvas 尺寸设成 resolution。页面只需暴露 window.renderAt(t)/TOTAL/ready。

// 包豪斯（材料层·几何构成）：红方块 / 蓝圆 / 黄条缓旋 + 黑条横移。确定性，t 的纯函数。
const SCENE_BAUHAUS = `
const c=document.getElementById('c'),ctx=c.getContext('2d');
window.TOTAL=0.8;window.ready=false;
window.renderAt=(t)=>{const a=t/window.TOTAL;
  ctx.fillStyle='#f4f1ea';ctx.fillRect(0,0,c.width,c.height);
  ctx.save();ctx.translate(640,360);ctx.rotate(a*Math.PI/5);
  ctx.fillStyle='#d1121d';ctx.fillRect(-240,-240,200,200);
  ctx.fillStyle='#1f4f9c';ctx.beginPath();ctx.arc(160,90,120,0,7);ctx.fill();
  ctx.fillStyle='#f3c40b';ctx.fillRect(40,150,200,60);ctx.restore();
  ctx.fillStyle='#111';ctx.fillRect(160+a*720,600,380,40);};
window.ready=true;`;

// 水墨（材料层·晕染 + 会动的高光）：远山灰阶晕染 + 涟漪扩散，seeded 噪声纹理。
const SCENE_INK = `
const c=document.getElementById('c'),ctx=c.getContext('2d');
const rng=s=>()=>{s=(Math.imul(s,1664525)+1013904223)|0;return (s>>>0)/4294967296;};
const r=rng(7);const dots=[...Array(1400)].map(()=>[r(),r(),r()*2+0.4]);
window.TOTAL=0.8;window.ready=false;
window.renderAt=(t)=>{const a=t/window.TOTAL,W=c.width,H=c.height;
  ctx.fillStyle='#efe9dd';ctx.fillRect(0,0,W,H);
  for(let i=0;i<3;i++){const y=H*0.33+i*H*0.16;ctx.fillStyle='rgba(40,50,60,'+(0.10+i*0.06)+')';
    ctx.beginPath();ctx.moveTo(0,H);for(let x=0;x<=W;x+=32){ctx.lineTo(x,y+Math.sin((x/160)+a*3+i)*40);}ctx.lineTo(W,H);ctx.closePath();ctx.fill();}
  dots.forEach((d,i)=>{ctx.fillStyle=i%3?'rgba(30,40,50,.05)':'rgba(255,255,255,.08)';ctx.fillRect(d[0]*W,d[1]*H,d[2],d[2]);});
  ctx.strokeStyle='rgba(20,30,40,'+(0.5*(1-a))+')';ctx.lineWidth=2;
  for(let k=0;k<3;k++){ctx.beginPath();ctx.arc(W*0.7,H*0.78,(a*160)+k*40,0,7);ctx.stroke();}};
window.ready=true;`;

function makeProject(): { dir: string; cleanup: () => void } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'yz-huashu-smoke-'));
  fs.mkdirSync(path.join(dir, 'scenes'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'scenes', 'bauhaus.html'), SCENE_BAUHAUS, 'utf8');
  fs.writeFileSync(path.join(dir, 'scenes', 'ink.html'), SCENE_INK, 'utf8');
  return { dir, cleanup: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

const enabled = process.env.YZ_CODE_VIDEO_E2E !== '0' && resolveChrome().ok;

describe.skipIf(!enabled)('huashu 风格 → code_video_render 原生 renderAt 冒烟', () => {
  it('包豪斯 + 水墨两场景合成一条 mp4（WebCodecs 首选路径，非截图降级）', async () => {
    const { dir, cleanup } = makeProject();
    try {
      const work = path.join(dir, 'work');
      const outFile = path.join(dir, 'huashu-out.mp4');
      fs.mkdirSync(work, { recursive: true });
      const project = validateCodeVideoProject({
        schemaVersion: 1, name: 'huashu-smoke', resolution: '720p', fps: 24,
        scenes: [
          { id: 'bauhaus', file: 'scenes/bauhaus.html', durationSec: 0.8, transition: 'fade' },
          { id: 'ink', file: 'scenes/ink.html', durationSec: 0.8 },
        ],
      }).project!;
      expect(project).toBeTruthy();

      const result = await renderCodeVideo({ project, projectDir: dir, outFile, workDir: work });

      expect(result.errors).toEqual([]);
      expect(result.ok).toBe(true);
      expect(result.usedFallback ?? []).toEqual([]); // ★ 走 WebCodecs，不降级
      expect(fs.existsSync(outFile)).toBe(true);
      expect(fs.statSync(outFile).size).toBeGreaterThan(2000);
    } finally {
      cleanup();
    }
  }, 180000);
});
