import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

/**
 * 截图两项真机交互反馈修复的防回归测试（2026-12-14）。
 *
 * 用户实报：
 *  ① 工具栏常驻选项太多、拥挤。
 *     修复：把 6 个颜色、识别/翻译、保存/贴图/录屏折进「▾」下拉菜单，常显只留
 *          撤销/重做/9 个标注工具/线宽/颜色▾/识别▾/更多▾/确认/取消。
 *  ② 点「识别文字 / 翻译」时整个选区框消失，只能干等结果，没有任何加载动画。
 *     根因：OCR 走 requestCompose → s.overlay.hide()，遮罩连选区一起藏掉，提示也在被藏的遮罩上。
 *     修复：有冻结帧时 OCR 不再隐藏遮罩（选区保持可见）；页面在选区中央显示旋转加载动画。
 *
 * 沿用本仓约定：主进程/框选页是纯脚本无法 import，对不变量做源码断言钉住。
 */

const ROOT = path.resolve(__dirname, '../../..');
const main = fs.readFileSync(path.join(ROOT, 'apps/desktop/main.cjs'), 'utf8');
const page = fs.readFileSync(path.join(ROOT, 'apps/desktop/snip-overlay.js'), 'utf8');
const html = fs.readFileSync(path.join(ROOT, 'apps/desktop/snip-overlay.html'), 'utf8');

describe('截图交互① OCR/翻译不再隐藏遮罩（选区不消失）', () => {
  it('requestCompose 仅在非「有冻结帧的 OCR」时才 overlay.hide()', () => {
    expect(main).toMatch(/var keepVisibleForOcr = \(action === 'ocr' && s\.baseImage && !s\.baseImage\.isEmpty\(\)\);/);
    expect(main).toMatch(/if \(!keepVisibleForOcr\) \{ try \{ s\.overlay\.hide\(\); \} catch \{\} \}/);
    // 不允许再出现「无条件 hide」的旧写法
    expect(main).not.toMatch(/^\s*try \{ s\.overlay\.hide\(\); \} catch \{\}\s*$/m);
  });
});

describe('截图交互② OCR 加载动画', () => {
  it('页面有 showLoading/hideLoading，runOcr 进入时显示、结果/超时/重置时收起', () => {
    expect(page).toMatch(/function showLoading\(text\) \{/);
    expect(page).toMatch(/function hideLoading\(\) \{/);
    expect(page).toMatch(/showLoading\(translate \? '正在识别并翻译…' : '正在识别文字…'\);/);
    // 结果回发收起
    expect(page).toMatch(/window\.snipAPI\.onOcrResult\(function \(r\) \{[\s\S]{0,200}hideLoading\(\);/);
    // 看门狗超时收起
    expect(page).toMatch(/runOcr\._t = setTimeout\(function \(\) \{[\s\S]{0,240}hideLoading\(\);/);
    // 新会话复位
    expect(page).toMatch(/hideLoading\(\); closeFlyouts\(\);/);
  });
  it('加载动画有旋转环 CSS（真·动画，非纯文字）', () => {
    expect(html).toMatch(/#ocrLoading[\s\S]*\{[\s\S]*display: none;[\s\S]*\}/);
    expect(html).toMatch(/\.ocrl-ring[\s\S]*animation: ocrlspin/);
    expect(html).toMatch(/@keyframes ocrlspin/);
  });
});

describe('截图交互① 工具条折叠菜单', () => {
  it('存在 makeFly / 折叠触发按钮与下拉面板，颜色·识别·更多走弹出', () => {
    expect(page).toMatch(/function makeFly\(cls, title, label, buildFn\) \{/);
    expect(page).toMatch(/flyPops\.push\(pop\);/);
    expect(page).toMatch(/makeFly\('tb-colorfly', '颜色'/);
    expect(page).toMatch(/makeFly\('tb-ocrfly', '文字识别 \/ 翻译', '识别'/);
    expect(page).toMatch(/makeFly\('tb-morefly', '更多：保存 \/ 贴图 \/ 录屏', '更多'/);
    // 菜单项文本命令
    expect(page).toMatch(/tbtn\('ocr', '识别文字 \(OCR\)'\)/);
    expect(page).toMatch(/tbtn\('ocrTrans', '识别并翻译'\)/);
    expect(page).toMatch(/tbtn\('save', '保存到本地'\)/);
    expect(page).toMatch(/tbtn\('pin', '贴图 \(P\) · 钉到屏幕'\)/);
    expect(page).toMatch(/tbtn\('record', '录屏 \(G\) · 就地把选区录成视频'\)/);
  });
  it('保留 9 个标注工具数组字面量，确认/取消仍常显', () => {
    expect(page).toMatch(/'rect', 'ellipse', 'arrow', 'pen', 'highlight', 'mosaic', 'spotlight', 'number', 'text'/);
    expect(page).toMatch(/toolbar\.appendChild\(btn\('ok', '确认 \(Enter\)'\)\);/);
    expect(page).toMatch(/toolbar\.appendChild\(btn\('cancel', '取消 \(Esc\)'\)\);/);
  });
  it('点击处理：折叠触发优先互斥展开，动作/选色后收起，色点同步当前颜色', () => {
    expect(page).toMatch(/var fly = e\.target\.closest\('\.tb-fly'\);/);
    expect(page).toMatch(/if \(fly && fly\._pop\) \{/);
    expect(page).toMatch(/closeFlyouts\(\);[\s\S]{0,80}fly\.classList\.add\('active'\); fly\._pop\.style\.display = 'block';/);
    expect(page).toMatch(/if \(colorTrigDot\) colorTrigDot\.style\.background = color;/);
    expect(page).toMatch(/closeFlyouts\(\); \/\/ 选完动作\/颜色后收起展开的菜单/);
    // 点画布也收起
    expect(page).toMatch(/hideHint\(\); \/\/ ★ 一开始操作就收起提示条，不再挡画面\s*\n\s*closeFlyouts\(\);/);
  });
  it('CSS 定义了 .tb-fly / .tb-pop / .tb-item', () => {
    expect(html).toMatch(/\.tb-fly \{/);
    expect(html).toMatch(/\.tb-pop \{[\s\S]*position: absolute;[\s\S]*\}/);
    expect(html).toMatch(/\.tb-pop \.tb-item \{/);
  });
});
