import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { compileVisualPlan } from '../src/services/visual-prompt-compiler.js';
import {
  buildVisualHtml, inlineVisualImage, moduleHeight,
  renderVisualLongImage, renderVisualPages,
} from '../src/services/visual-renderer.js';
import { getVisualTemplate } from '../src/services/visual-template-catalog.js';

const compiled = compileVisualPlan({
  projectId: 'vp_render',
  template: getVisualTemplate('tpl_visual_detail')!,
  modules: getVisualTemplate('tpl_visual_detail')!.modules,
  brief: { productName: '咖啡 <script>alert(1)</script>', sellingPoints: ['3 秒冷溶'] },
  capabilities: { hasImageModel: false, supportsImageToImage: false },
});
const plan = compiled.plan;
let tmpDir = '';

describe('视觉确定性渲染器', () => {
  beforeAll(async () => {
    tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'yz-visual-render-'));
  });
  afterAll(async () => {
    if (tmpDir) await fsp.rm(tmpDir, { recursive: true, force: true });
  });

  it('逐页与长图使用同一模块顺序且高度累加一致，无脚本注入', () => {
    const html = buildVisualHtml(plan);
    const ids = [...html.matchAll(/data-module-id="([^"]+)"/g)].map((m) => m[1]);
    expect(ids).toEqual(plan.modules.map((m) => m.id));
    expect(html).not.toContain('<script>');
    expect(html).toContain('alert(1)');
    const totalHeight = plan.modules.reduce((s, m) => s + moduleHeight(plan, m), 0);
    expect(html).toContain(`height:${totalHeight}px;`);
    expect(html).toContain('overflow: hidden');
    expect(html).toContain('word-break: break-word');
  });

  it('单模块渲染只输出该模块', () => {
    const html = buildVisualHtml(plan, {}, 'feature');
    const ids = [...html.matchAll(/data-module-id="([^"]+)"/g)].map((m) => m[1]);
    expect(ids).toEqual(['feature']);
  });

  it('拒绝外链图片，只接受本机绝对路径或 dataURL', async () => {
    await expect(inlineVisualImage('https://example.com/a.png')).rejects.toThrow('不接受外链');
    await expect(inlineVisualImage('relative/a.png')).rejects.toThrow('必须是绝对路径');
    expect(await inlineVisualImage('data:image/png;base64,AAAA')).toBe('data:image/png;base64,AAAA');
    const local = path.join(tmpDir, 'local.png');
    await fsp.writeFile(local, Buffer.from('png-bytes'));
    expect(await inlineVisualImage(local)).toMatch(/^data:image\/png;base64,/);
  });

  it('注入截图函数可确定性产出逐页与长图 PNG，失败不返回占位图', async () => {
    const screenshot = async (_html: string, width: number, height: number) =>
      Buffer.from(`PNG:${width}x${height}`);
    const pagesDir = path.join(tmpDir, 'pages');
    const pages = await renderVisualPages(plan, pagesDir, { screenshot });
    expect(pages).toHaveLength(plan.modules.length);
    expect(pages[0].filePath).toContain('01-hero.png');
    expect(await fsp.readFile(pages[0].filePath, 'utf8')).toBe(`PNG:${plan.canvas.width}x${moduleHeight(plan, plan.modules[0])}`);

    const longPath = path.join(tmpDir, 'long.png');
    await renderVisualLongImage(plan, longPath, { screenshot });
    const expectedHeight = plan.modules.reduce((s, m) => s + moduleHeight(plan, m), 0);
    expect(await fsp.readFile(longPath, 'utf8')).toBe(`PNG:${plan.canvas.width}x${expectedHeight}`);
    await expect(renderVisualLongImage(plan, longPath, { screenshot: async () => Buffer.alloc(0) }))
      .rejects.toThrow('长图渲染结果为空');
  });
});
