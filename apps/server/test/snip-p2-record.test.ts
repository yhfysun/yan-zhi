import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

/**
 * 截图 P2-1「模式分叉」防回归测试（对标 PixPin，2026-12-14）。
 *
 * PixPin 的一次框选是个状态机：选区确定后就地 G=录屏 / Shift+C=复制，不再另起一次框选。
 * 此前录屏永远「另起一次框选」（screen-recorder.start 内部 capture({mode:'region'})），
 * 用户已经框好的选区被浪费、还得重画。这里把就地 G / Shift+C 打通并锁死。
 *
 * 跨 main.cjs / snip-preload / snip-overlay / ChatInputArea / screen-recorder store。
 */

const REPO_ROOT = path.resolve(__dirname, '../../..');
const read = (rel: string) => fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8');
const mainSrc = read('apps/desktop/main.cjs');
const snipPreload = read('apps/desktop/snip-preload.cjs');
const overlaySrc = read('apps/desktop/snip-overlay.js');
const chatSrc = read('packages/ui/src/components/chat/ChatInputArea.vue');
const storeSrc = read('packages/ui/src/stores/screen-recorder.ts');

describe('P2-1 就地录屏：主进程用已有选区结算 region', () => {
  it('snip:record-request → finishSnip 以 region 形态回（与 snip:confirm 的 region 分支同形）', () => {
    const block = (() => {
      const at = mainSrc.indexOf("ipcMain.on('snip:record-request'");
      expect(at, '应有 snip:record-request 处理').toBeGreaterThanOrEqual(0);
      return mainSrc.slice(at, at + 700);
    })();
    expect(block).toContain("mode: 'region'");
    expect(block).toContain('rect,');
    expect(block).toContain('scaleFactor');
    expect(block).toContain('finishSnip');
    // 不做二次框选，也不走截图合成
    expect(block).not.toContain('requestCompose');
  });

  it('Shift+C：snip:copy-request → requestCompose(..., "copy", ...)，onComposed 有 copy 分支写剪贴板', () => {
    expect(mainSrc).toMatch(/ipcMain\.on\('snip:copy-request'/);
    expect(mainSrc).toMatch(/requestCompose\(s, 'copy', r\)/);
    const copyBlock = (() => {
      const at = mainSrc.indexOf("if (action === 'copy') {");
      expect(at, 'onComposed 应有 copy 分支').toBeGreaterThanOrEqual(0);
      return mainSrc.slice(at, at + 600);
    })();
    expect(copyBlock).toContain('clipboard.writeImage');
    expect(copyBlock).toContain("mode: 'clipboard'");
    expect(copyBlock).toContain('finishSnip');
  });
});

describe('P2-1 就地录屏：桥与页面', () => {
  it('snip-preload 暴露 record(rect) / copy(rect)', () => {
    expect(snipPreload).toMatch(/record: \(rect\) => ipcRenderer\.send\('snip:record-request'/);
    expect(snipPreload).toMatch(/copy: \(rect\) => ipcRenderer\.send\('snip:copy-request'/);
  });

  it('框选页：录屏按钮 + G 键 + Shift+C，且都带 valid() 门槛', () => {
    expect(overlaySrc).toContain("tbtn('record', '录屏 (G)");
    expect(overlaySrc).toMatch(/e\.key === 'G' \|\| e\.key === 'g'\) && !e\.ctrlKey[\s\S]{0,140}doRecord\(\)/);
    expect(overlaySrc).toMatch(/e\.key === 'C' \|\| e\.key === 'c'\) && e\.shiftKey[\s\S]{0,160}doCopy\(\)/);
    expect(overlaySrc).toMatch(/function doRecord\(\) \{[\s\S]{0,200}window\.snipAPI\.record\(selRect\(\)\)/);
    expect(overlaySrc).toMatch(/function doCopy\(\) \{[\s\S]{0,260}window\.snipAPI\.copy\(selRect\(\)\)/);
  });
});

describe('P2-1 就地录屏：渲染层复用选区开录', () => {
  it('screenRecorder.start 接受可选 preSel，有选区则跳过二次框选', () => {
    expect(storeSrc).toMatch(/async function start\(preSel\?: \{ rect\?: RegionRect; display\?: RegionDisplay \}\)/);
    // 有 preSel.rect 时直接用，不再 capture
    expect(storeSrc).toMatch(/preSel && preSel\.rect \? \{ ok: true, rect: preSel\.rect, display: preSel\.display \}/);
  });

  it('ChatInputArea 处理 region 结果 → 用当前选区直接开录（不附件）', () => {
    expect(chatSrc).toMatch(/res\.mode === 'region' && res\.rect\)/);
    expect(chatSrc).toMatch(/screenRecorder\.start\(\{ rect: res\.rect, display: res\.display \}\)/);
  });

  it('ChatInputArea 处理 clipboard 结果 → 提示已复制、不塞附件', () => {
    expect(chatSrc).toMatch(/res\.mode === 'clipboard'\)/);
    // 该分支必须在 dataUrl 附件处理之前（否则带 region 的空 dataUrl 会误走 else）
    const clipAt = chatSrc.indexOf("res.mode === 'clipboard'");
    const dataAt = chatSrc.indexOf('if (res?.ok && res.dataUrl)');
    expect(clipAt).toBeGreaterThan(-1);
    expect(clipAt).toBeLessThan(dataAt);
  });
});
