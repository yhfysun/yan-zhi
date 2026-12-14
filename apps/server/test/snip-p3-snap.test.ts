import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

/**
 * 截图 P3-1「控件级元素吸附」防回归测试（对标 PixPin 单击选中按钮/文本块，2026-12-14）。
 *
 * 两半：
 *  ① 纯逻辑模块 snip-snap.cjs（解析 / 选优 / 坐标换算）—— 直接 require 断言真行为；
 *  ② 原生 UIA helper + IPC + 渲染层接线 —— 跨文件、csc/UIA 无法在本进程实跑，按仓库约定用源码断言。
 *
 * 安全网：整条路径 fail-open —— helper 不可用 / UIA 未命中 / 超时都返回 null，
 * 渲染层回落到窗口吸附。选**独立 helper + 按需调用（非 mousemove）+ 严格超时**，
 * 既拿到 PixPin 的控件吸附，又不给稳定的抓屏/窗口枚举路径引入回归。
 */

const ROOT = path.resolve(__dirname, '../../..');
const read = (...p: string[]) => fs.readFileSync(path.join(ROOT, ...p), 'utf8');
const snap = require(path.join(ROOT, 'apps/desktop/snip-snap.cjs'));
const main = read('apps/desktop/main.cjs');
const overlay = read('apps/desktop/snip-overlay.js');
const preload = read('apps/desktop/snip-preload.cjs');

describe('P3-1 snip-snap 纯逻辑 · 解析', () => {
  it('parseElementLine 容错：坏 JSON / 非数组 / 缺几何字段 → 过滤或 []', () => {
    expect(snap.parseElementLine('not json')).toEqual([]);
    expect(snap.parseElementLine('{"x":1}')).toEqual([]);
    expect(snap.parseElementLine('')).toEqual([]);
    const ok = snap.parseElementLine('[{"x":0,"y":0,"width":10,"height":10,"name":"按钮","type":"ButtonControl","depth":0},{"x":1,"y":1,"width":"bad"}]');
    expect(ok).toHaveLength(1);
    expect(ok[0]).toMatchObject({ name: '按钮', type: 'ButtonControl', depth: 0 });
  });
});

describe('P3-1 snip-snap 纯逻辑 · 选优', () => {
  it('取面积最小的合理控件，跳过像整窗/背景的大块', () => {
    const rects = [
      { x: 0, y: 0, width: 1920, height: 1080 },  // 背景/整屏
      { x: 100, y: 100, width: 600, height: 400 }, // 窗内大面板
      { x: 120, y: 120, width: 90, height: 30 },   // 按钮 ← 应选中
      { x: 121, y: 121, width: 2, height: 2 },     // 太小（<minSide），跳过
    ];
    expect(snap.pickBestElement(rects, { minSide: 8, maxAreaFrac: 0.85 })).toMatchObject({ width: 90, height: 30 });
  });
  it('全是巨大块时退化：仍返回最小者，绝不返回 null（除非空输入）', () => {
    const big = [{ x: 0, y: 0, width: 1920, height: 1080 }, { x: 0, y: 0, width: 1600, height: 900 }];
    expect(snap.pickBestElement(big, { minSide: 8, maxAreaFrac: 0.85 })).toMatchObject({ width: 1600 });
    expect(snap.pickBestElement([], {})).toBeNull();
    expect(snap.pickBestElement([{ x: 0, y: 0, width: 0, height: 5 }], {})).toBeNull();
  });
});

describe('P3-1 snip-snap 纯逻辑 · 坐标', () => {
  it('physicalToLogical 减物理原点再除 scale', () => {
    const r = snap.physicalToLogical({ x: 200, y: 100, width: 100, height: 50 }, { x: 0, y: 0 }, 2);
    expect(r).toMatchObject({ x: 100, y: 50, width: 50, height: 25 });
    const off = snap.physicalToLogical({ x: 2592, y: 1080, width: 100, height: 50 }, { x: 1920, y: 0 }, 1);
    expect(off).toMatchObject({ x: 672, y: 1080 });
  });
  it('clipToScreen 裁到屏内，非正尺寸返回 null', () => {
    expect(snap.clipToScreen({ x: -10, y: 5, width: 50, height: 20 }, 1000, 800)).toMatchObject({ x: 0, width: 40 });
    expect(snap.clipToScreen({ x: 0, y: 0, width: -1, height: 10 }, 1000, 800)).toBeNull();
  });
});

describe('P3-1 接线 · 原生 helper + IPC（源码断言）', () => {
  const uiBlock = () => {
    const at = main.indexOf('async function ensureUiCapExe');
    return main.slice(at, at + 260);
  };
  it('独立 UIA helper：--point 用 FromPoint 取元素链，不遍历整树，配 UIAutomation 引用', () => {
    expect(main).toMatch(/const UIA_CS = `/);
    expect(main).toContain('AutomationElement.FromPoint');
    expect(main).toContain('ControlViewWalker.GetParent');
    expect(main).toContain('args[0] == "--point"');
    const ua = uiBlock();
    expect(ua).toContain("ensureHelperExe('yan-zhi-uia-v1'");
    expect(ua).toContain('UIAutomationClient.dll');
    expect(ua).toContain('UIAutomationTypes.dll');
    expect(ua).toContain('WindowsBase.dll');
  });

  it('snip:element-at：物理↔逻辑换算同 list-windows、严格超时、全程 fail-open 返回 null', () => {
    expect(main).toMatch(/ipcMain\.handle\('snip:element-at'/);
    const at = main.indexOf("ipcMain.handle('snip:element-at'");
    const body = main.slice(at, at + 1900);
    expect(body).toContain('ensureUiCapExe');
    expect(body).toMatch(/timeout: 1500/);
    expect(body).toMatch(/\['--point', String\(physX\), String\(physY\)\]/);
    expect(body).toContain('snipSnap.pickBestElement');
    expect(body).toContain('snipSnap.clipToScreen');
    // helper 缺失 / 无候选 / 异常都返回 null（不 throw 卡住渲染层）
    expect(body).toMatch(/if \(!exe\)[\s\S]{0,80}return null/);
    expect(body).toMatch(/catch \(err\) \{[\s\S]{0,120}return null/);
  });
});

describe('P3-1 接线 · 渲染层 / 桥（源码断言）', () => {
  it('preload 暴露 elementAt → snip:element-at', () => {
    expect(preload).toMatch(/elementAt: \(pt\) => ipcRenderer\.invoke\('snip:element-at', pt\)/);
  });
  it('Alt+单击吸附控件，否则选整窗；Tab 取 lastCursor 处控件', () => {
    expect(overlay).toMatch(/if \(e\.altKey && window\.snipAPI && window\.snipAPI\.elementAt\)/);
    expect(overlay).toMatch(/snapElementAt\(e\.clientX, e\.clientY\)/);
    expect(overlay).toMatch(/e\.key === 'Tab'[\s\S]{0,200}snapElementAt\(lastCursor\.x, lastCursor\.y\)/);
  });
  it('snapElementAt 请求中防抖、失败给提示、不静默卡死；mousemove 跟踪 lastCursor', () => {
    expect(overlay).toMatch(/if \(elSnapping\) return;/);
    expect(overlay).toMatch(/lastCursor\.x = e\.clientX; lastCursor\.y = e\.clientY;/);
    expect(overlay).toMatch(/\.then\(function \(rect\) \{[\s\S]{0,60}elSnapping = false;/);
    expect(overlay).toMatch(/elSnapping = false;[\s\S]{0,120}控件识别不可用/);
  });
});
