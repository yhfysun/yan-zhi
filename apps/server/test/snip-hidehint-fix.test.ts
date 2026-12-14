import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

/**
 * 截图「隐藏本应用」与「提示条常驻」两处真机反馈修复的防回归测试（2026-12-14）。
 *
 * 用户实报（附截图）：
 *  ① 选了「截图隐藏本应用」，但遮罩背景里仍是自己的应用（被压暗成半透明），根本截不到别的软件。
 *     根因：win.hide() 异步、DWM 摘窗需要时间，旧代码固定 sleepMs(30) 就抓冻结帧 → 帧里还有本应用。
 *     修复：等 'hide' 事件落地（带超时兜底）再补 DWM 余量才抓帧；并一并隐藏宠物/剪贴板等本应用窗。
 *  ② 顶部提示条全程常驻，挡住屏幕顶部要截的内容，且不能移走。
 *     修复：进入时短暂显示、数秒后自动淡出，任何 mousedown 立即收起。
 *
 * 沿用本仓约定：主进程/框选页是纯脚本无法 import，对不变量做源码断言钉住。
 */

const ROOT = path.resolve(__dirname, '../../..');
const main = fs.readFileSync(path.join(ROOT, 'apps/desktop/main.cjs'), 'utf8');
const page = fs.readFileSync(path.join(ROOT, 'apps/desktop/snip-overlay.js'), 'utf8');

describe('截图修复① hideApp 真正生效后才抓冻结帧', () => {
  it('主窗口隐藏改为等 hide 事件（带兜底超时）+ DWM 余量，而非写死 sleepMs(30) 直接抓', () => {
    // 仍保留 hideApp=false 的轻量分支
    expect(main).toMatch(/if \(hideApp\) \{[\s\S]{0,700}else \{\s*\n\s*await sleepMs\(30\);/);
    // 关键：监听 'hide' 事件再 resolve
    const blk = main.slice(main.indexOf('let extraHidden = []'));
    expect(blk).toMatch(/win\.once\('hide', fin\)/);
    expect(blk).toMatch(/setTimeout\(fin, 250\)/);
    // hide 事件后再补一帧 DWM 余量才抓
    expect(blk).toMatch(/await sleepMs\(80\);[\s\S]{0,900}captureFrameClean\(targetDisplay\)/);
  });

  it('hideApp 时一并隐藏当前可见的宠物 / 剪贴板窗，只记录本次隐藏项', () => {
    expect(main).toMatch(/\[petWindow, clipPanelWindow\]/);
    expect(main).toMatch(/if \(w && !w\.isDestroyed\(\) && w\.isVisible\(\)\) \{ w\.hide\(\); extraHidden\.push\(w\); \}/);
    // 记进会话，供收尾精确恢复
    expect(main).toMatch(/snipSession = \{[\s\S]{0,400}extraHidden \}/);
  });

  it('收尾只恢复本次被隐藏的窗（showInactive 不抢焦点），不弹出用户本已关着的', () => {
    const fin = main.slice(main.indexOf('function finishSnip'));
    expect(fin).toMatch(/Array\.isArray\(s\.extraHidden\)/);
    expect(fin).toMatch(/!w\.isVisible\(\)\) w\.showInactive\(\)/);
  });
});

describe('截图修复② 顶部提示条不再常驻挡画面', () => {
  it('每轮进入短暂显示提示，数秒后自动淡出', () => {
    expect(page).toMatch(/function showHint\(\)/);
    // resetSession 内调用 showHint 重新武装提示条
    expect(page).toMatch(/setDim\(true\);\s*\n\s*showHint\(\);/);
    expect(page).toMatch(/function hideHint\(\)/);
    expect(page).toMatch(/hintTimer = setTimeout\(hideHint, \d+\)/);
    expect(page).toMatch(/opacity \.25s ease/);
  });
  it('任何 mousedown 立即收起提示', () => {
    const md = page.slice(page.indexOf("document.addEventListener('mousedown'"));
    expect(md.slice(0, 200)).toMatch(/hideHint\(\);/);
  });
  it('提示条在 HTML 里存在（默认不再无脑常驻可见，由 JS 控制显隐）', () => {
    const html = fs.readFileSync(path.join(ROOT, 'apps/desktop/snip-overlay.html'), 'utf8');
    expect(html).toMatch(/id="hint"/);
  });
});

describe('截图修复③ 工具条可拖动（挡住内容时能挪走，对标 PixPin）', () => {
  const html = fs.readFileSync(path.join(ROOT, 'apps/desktop/snip-overlay.html'), 'utf8');
  it('工具条最前有拖拽把手 grip，mousedown 进入 tbDrag 并置 toolbarMoved', () => {
    expect(page).toMatch(/grip\.className = 'tb-grip'/);
    expect(page).toMatch(/grip\.addEventListener\('mousedown'[\s\S]{0,220}tbDrag = \{ dx: e\.clientX - toolbar\.offsetLeft, dy: e\.clientY - toolbar\.offsetTop \}/);
    expect(page).toMatch(/toolbarMoved = true;/);
    expect(html).toMatch(/\.tb-grip\s*\{[^}]*cursor: grab/);
  });
  it('mousemove 优先处理拖条（钳在屏内），mouseup 收尾；positionToolbar 尊重手动位置', () => {
    expect(page).toMatch(/if \(tbDrag\) \{[\s\S]{0,300}toolbar\.style\.left = nx \+ 'px'; toolbar\.style\.top = ny \+ 'px';/);
    expect(page).toMatch(/if \(tbDrag\) \{ tbDrag = null; document\.body\.style\.cursor = ''; return; \}/);
    expect(page).toMatch(/if \(toolbarMoved\) return;/);
  });
  it('★ 松手即停：用捕获阶段 mouseup 收尾（绕开工具条自身 stopPropagation 吞掉 mouseup 导致拖不停）', () => {
    expect(page).toMatch(/var endDrag = function \(\) \{[\s\S]{0,160}tbDrag = null;[\s\S]{0,160}removeEventListener\('mouseup', endDrag, true\);/);
    expect(page).toMatch(/window\.addEventListener\('mouseup', endDrag, true\);/);
  });
  it('新选区（重新框选 / 整窗·控件吸附）重置 toolbarMoved，工具条重新吸附', () => {
    expect(page).toMatch(/if \(ops\.length\) snapshotOps\(\);\s*\n\s*toolbarMoved = false;/);
    expect(page).toMatch(/snapshotOps\(\);\s*\n\s*toolbarMoved = false;/);
  });
  it('松手即停：捕获+冒泡双收尾、拖拽期放行工具条 mouseup、失焦兜底，杜绝「能拖停不了」', () => {
    // 工具条阻断外溢时，拖拽中的 mouseup 必须放行冒泡到 window
    expect(page).toMatch(/if \(ev === 'mouseup' && tbDrag\) return;/);
    // window 冒泡阶段收尾
    expect(page).toMatch(/window\.addEventListener\('mouseup', function \(e\) \{[\s\S]{0,120}if \(tbDrag\) \{ tbDrag = null; document\.body\.style\.cursor = ''; return; \}/);
    // 失焦兜底收尾
    expect(page).toMatch(/window\.addEventListener\('blur', function \(\) \{[\s\S]{0,120}if \(tbDrag\) \{ tbDrag = null;/);
  });
});

