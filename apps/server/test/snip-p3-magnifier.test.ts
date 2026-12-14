import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

/**
 * 截图 P3-2「放大镜 / 取色」防回归测试（对标 PixPin，2026-12-14）。
 *
 * PixPin 在框选时光标处实时显示放大取景 + RGB/HEX，按 C 复制色值。
 * 此前我们完全没有：设计师取个色得另开工具，对齐像素全靠眼。
 *
 * 依赖冻结帧（freezeEl）—— 实时屏幕无法在本页读像素，所以仅在冻结帧可用时工作；
 * 取不到 / 画布被 taint 时降级（只隐藏色值或整个放大镜），不报错打断框选。
 */

const REPO_ROOT = path.resolve(__dirname, '../../..');
const overlaySrc = fs.readFileSync(path.join(REPO_ROOT, 'apps/desktop/snip-overlay.js'), 'utf8');

describe('P3-2 放大镜 / 取色', () => {
  it('创建放大镜 DOM，仅冻结帧可用时更新', () => {
    expect(overlaySrc).toContain("magEl.id = 'magnifier'");
    expect(overlaySrc).toMatch(/function updateMagnifier\(clientX, clientY\) \{/);
    // 冻结帧未就绪 / 正在标注 / 选了工具 / 编辑文字 → 隐藏
    expect(overlaySrc).toMatch(/if \(!freezeReady\(\) \|\| annotate \|\| tool \|\| editing\) \{ hideMagnifier\(\); return; \}/);
  });

  it('取景用 drawImage 放大冻结帧，取色用 getImageData 读中心像素（带 taint 兜底）', () => {
    const block = (() => {
      const at = overlaySrc.indexOf('function updateMagnifier(clientX, clientY) {');
      expect(at).toBeGreaterThanOrEqual(0);
      return overlaySrc.slice(at, at + 1600);
    })();
    expect(block).toContain('magCtx.drawImage(freezeEl,');
    expect(block).toContain('getImageData(c, c, 1, 1)');
    expect(block).toContain('magHex = ');
    expect(block).toContain('catch');
  });

  it('mousemove：框选与空闲态跟随更新，移动/缩放/绘制标注时隐藏', () => {
    // 跟随：dragging 分支与 !annotate 空闲分支各调用一次
    expect((overlaySrc.match(/updateMagnifier\(e\.clientX, e\.clientY\)/g) || []).length).toBeGreaterThanOrEqual(2);
    // 标注绘制中隐藏
    expect(overlaySrc).toMatch(/var px = e\.clientX \* r, py = e\.clientY \* r;\s*\n\s*hideMagnifier\(\);/);
  });

  it('按 C 复制当前色值（需有 magHex，且不要求已有选区）', () => {
    expect(overlaySrc).toMatch(/!e\.altKey && !editing && magHex\)/);
    expect(overlaySrc).toMatch(/window\.snipAPI\.copyText\(magHex\.toUpperCase\(\)\)/);
  });

  it('会话重置隐藏放大镜，避免下一轮残留', () => {
    expect(overlaySrc).toMatch(/ops = \[\]; batches = \[\];[\s\S]{0,120}hideMagnifier\(\);/);
  });
});
