import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import geom from '../../desktop/pin-geom.cjs';

/**
 * 贴图（钉屏）P1 防回归测试（对标 PixPin「贴图」，2026-12-14）。
 *
 * 贴图是 PixPin 唯一「换不走」的能力：一次框选后把图钉成独立置顶窗，可缩放/调透明/
 * 复制/另存/问 AI，截图流程结束后仍留在屏幕上当参照。它横跨三处：
 *   - pin-geom.cjs：纯几何/状态计算（缩放步长、中心锚定重排、透明度步进）→ 行为测试
 *   - main.cjs：贴图窗管理 + pin:* IPC + snip:pin-request 合成入口 + 全局热键 → 源码不变量
 *   - snip-preload.cjs / preload.cjs / settings / ChatInputArea：选区→贴图的通路 → 源码不变量
 *
 * 沿用本仓既有做法（snip-p0-hardening.test.ts）：主进程与框选页是纯脚本无法 import，
 * 对不变量做源码断言钉住；有算法的部分（几何）持真实模块做行为测试。
 */

const REPO_ROOT = path.resolve(__dirname, '../../..');
const read = (rel: string) => fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8');
const mainSrc = read('apps/desktop/main.cjs');
const snipPreload = read('apps/desktop/snip-preload.cjs');
const preload = read('apps/desktop/preload.cjs');
const overlaySrc = read('apps/desktop/snip-overlay.js');
const settingsSrc = read('packages/ui/src/stores/settings.ts');
const chatUiSrc = read('packages/ui/src/components/chat/ChatInputArea.vue');

/** 截取 createPinWindow 函数体：main.cjs 里 win.on('closed') / showInactive 等多处同名，
 *  必须限定在这个函数范围内断言，否则会锚到别的子窗口代码。 */
function pinWindowBody(): string {
  const at = mainSrc.indexOf('function createPinWindow(');
  expect(at, 'main.cjs 应定义 createPinWindow').toBeGreaterThanOrEqual(0);
  // 从函数头截到下一个顶层 function 之前（贴图相关函数紧邻其后）
  const rest = mainSrc.slice(at);
  const end = rest.indexOf('\nfunction getPinWinFromSender');
  return end > 0 ? rest.slice(0, end) : rest.slice(0, 2600);
}

describe('P1 贴图几何 pin-geom（纯函数行为）', () => {
  it('initialLogicalSize 沿用选区尺寸并钳到区间', () => {
    expect(geom.initialLogicalSize({ width: 300, height: 200 })).toEqual({ width: 300, height: 200 });
    expect(geom.initialLogicalSize({ width: 0, height: 0 }).width).toBeGreaterThanOrEqual(geom.MIN_LOGICAL);
    expect(geom.initialLogicalSize(null).height).toBeGreaterThanOrEqual(geom.MIN_LOGICAL);
  });

  it('nextScale 放大/缩小有界，到边界 applied=false', () => {
    const up = geom.nextScale(1, 1);
    expect(up.applied).toBe(true);
    expect(up.scale).toBeGreaterThan(1);
    // 顶到 MAX 后不再变
    let s = geom.MAX_SCALE;
    const capped = geom.nextScale(s, 1);
    expect(capped.scale).toBeCloseTo(geom.MAX_SCALE);
    expect(capped.applied).toBe(false);
    // 触底同理
    let d = geom.MIN_SCALE;
    expect(geom.nextScale(d, -1).applied).toBe(false);
  });

  it('非法/缺省缩放值回退到 1 而不是 NaN', () => {
    expect(geom.nextScale(undefined as any, 1).scale).toBeCloseTo(geom.SCALE_STEP);
    expect(Number.isFinite(geom.nextScale(0, 1).scale)).toBe(true);
  });

  it('nextOpacity 钳在 [MIN,MAX] 且步长为正负', () => {
    expect(geom.nextOpacity(1, 1)).toBeLessThanOrEqual(geom.MAX_OPACITY);
    const o = geom.nextOpacity(1, -1);
    expect(o).toBeLessThan(1);
    expect(o).toBeGreaterThanOrEqual(geom.MIN_OPACITY);
    // 触底后不会小于 MIN_OPACITY（防整窗隐形找不回）
    expect(geom.nextOpacity(geom.MIN_OPACITY, -1)).toBeGreaterThanOrEqual(geom.MIN_OPACITY);
  });

  it('boundsFromCenter 以中心为锚：尺寸变小仍居中，越界被钳回工作区', () => {
    const wa = { x: 0, y: 0, width: 1000, height: 800 };
    const center = { x: 500, y: 400 };
    const b = geom.boundsFromCenter(center, { width: 200, height: 100 }, wa);
    expect(b.x).toBe(400);
    expect(b.y).toBe(350);
    expect(b.width).toBe(200);
    // 中心贴边时不越界
    const edge = geom.boundsFromCenter({ x: 50, y: 50 }, { width: 200, height: 100 }, wa);
    expect(edge.x).toBeGreaterThanOrEqual(0);
    expect(edge.y).toBeGreaterThanOrEqual(0);
    // 尺寸不小于工作区 → 左上贴原点
    const big = geom.boundsFromCenter({ x: 500, y: 400 }, { width: 2000, height: 2000 }, wa);
    expect(big.x).toBe(0);
    expect(big.y).toBe(0);
  });
});

describe('P1 贴图 main.cjs 接线（不变量）', () => {
  it('有独立贴图窗注册表与 webContents 反查', () => {
    expect(mainSrc).toContain('const pinWindows = new Set();');
    expect(mainSrc).toContain('const pinWinBySender = new Map();');
    expect(mainSrc).toMatch(/function createPinWindow\(imagePath, logical, workArea\)/);
  });

  it('贴图走同一套合成管线：snip:pin-request → requestCompose(..., "pin", ...)', () => {
    expect(mainSrc).toMatch(/ipcMain\.on\('snip:pin-request'/);
    expect(mainSrc).toMatch(/requestCompose\(s, 'pin', r\)/);
  });

  it('onComposed 有 pin 分支：落临时 PNG、建窗、回发 pinned，且**不结算**会话（可继续编辑）', () => {
    const pinBlock = (() => {
      const at = mainSrc.indexOf("if (action === 'pin') {");
      expect(at, 'onComposed 应含 pin 分支').toBeGreaterThanOrEqual(0);
      return mainSrc.slice(at, at + 900);
    })();
    expect(pinBlock).toContain('savePinTempPng(dataUrl)');
    expect(pinBlock).toContain('createPinWindow(');
    expect(pinBlock).toContain("pinned: true");
    expect(pinBlock).toContain("send('snip:save-result', result)");
    // 关键：贴图后仍要把框选窗 show 回来，而不是 finishSnip
    expect(pinBlock).toContain('s.overlay.show()');
    expect(pinBlock).not.toContain('finishSnip');
  });

  it('贴图窗渲染层动作 IPC 齐全：缩放 / 透明度 / 关闭', () => {
    expect(mainSrc).toMatch(/ipcMain\.on\('pin:scale'/);
    expect(mainSrc).toMatch(/ipcMain\.on\('pin:opacity'/);
    expect(mainSrc).toMatch(/ipcMain\.on\('pin:close'/);
  });

  it('贴图是参照物：以 showInactive 出现（不抢正在输入的应用焦点），并置顶 screen-saver 层', () => {
    const body = pinWindowBody();
    expect(body).toContain('win.showInactive()');
    expect(body).toContain("setAlwaysOnTop(true, 'screen-saver')");
  });

  it('贴图窗关闭时回收自建临时 PNG（只删 temp 下 yz-pin-*），避免 temp 泄漏', () => {
    const body = pinWindowBody();
    expect(body).toMatch(/win\.on\('closed'/);
    expect(body).toContain('yz-pin-');
    expect(body).toContain('fs.unlinkSync');
  });

  it('剪贴板一键贴图热键：Ctrl+Alt+2，读剪贴板图片钉屏，空剪贴板给 Notification 提示', () => {
    expect(mainSrc).toContain("const PIN_DEFAULT_ACCEL = 'Control+Alt+2';");
    expect(mainSrc).toMatch(/function pinClipboardImage\(\)/);
    expect(mainSrc).toMatch(/clipboard\.readImage\(\)/);
    expect(mainSrc).toMatch(/setPinHotkey\(PIN_DEFAULT_ACCEL\)/); // 启动即占坑
    expect(mainSrc).toMatch(/ipcMain\.handle\('shortcut:setPin'/);
  });

  it('贴图右键问 AI：把图 dataUrl 送回主窗口会话（screenshot:pin-to-chat）', () => {
    expect(mainSrc).toMatch(/function pinAskAi\(/);
    expect(mainSrc).toContain("send('screenshot:pin-to-chat'");
    expect(mainSrc).toMatch(/label: '问 AI（带入会话）'/);
  });
});

describe('P1 贴图 桥与设置接线（不变量）', () => {
  it('框选页 preload 暴露 pin(rect)，页面工具条/ P 键真的调它', () => {
    expect(snipPreload).toMatch(/pin: \(rect\) => ipcRenderer\.send\('snip:pin-request'/);
    expect(overlaySrc).toContain('window.snipAPI.pin(selRect())');
    expect(overlaySrc).toMatch(/cmd === 'pin'/);
    expect(overlaySrc).toMatch(/e\.key === 'P' \|\| e\.key === 'p'/);
  });

  it('主窗口 preload 暴露贴图热键读写 + pin-to-chat 监听', () => {
    expect(preload).toContain("invoke('shortcut:getPin')");
    expect(preload).toContain("invoke('shortcut:setPin'");
    expect(preload).toMatch(/onPinToChat:[\s\S]{0,120}?on\('screenshot:pin-to-chat'/);
  });

  it('设置项存在且默认 Control+Alt+2', () => {
    expect(settingsSrc).toContain('screenshotPinAccelerator: string;');
    expect(settingsSrc).toContain("screenshotPinAccelerator: 'Control+Alt+2',");
  });

  it('渲染层：挂载时同步贴图热键，并把 pin-to-chat 图塞进输入框附件', () => {
    expect(chatUiSrc).toContain('syncPinHotkey()');
    expect(chatUiSrc).toMatch(/onPinToChat\(\(info: any\) => \{ attachPinnedImage\(info\?\.dataUrl\)/);
    expect(chatUiSrc).toMatch(/function attachPinnedImage\(dataUrl\?: string\)/);
    expect(chatUiSrc).toMatch(/attachPinnedImage[\s\S]{0,400}?addFiles\(\[new File\(\[blob\]/);
  });
});
