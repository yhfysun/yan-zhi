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
const py = fs.readFileSync(path.join(ROOT, 'packages/core/src/tool/builtin/python-scripts/ocr_rapid.py'), 'utf8');
const ocrSvc = fs.readFileSync(path.join(ROOT, 'apps/server/src/services/ocr.ts'), 'utf8');
const ocrRoute = fs.readFileSync(path.join(ROOT, 'apps/server/src/routes/tools.ts'), 'utf8');
const preload = fs.readFileSync(path.join(ROOT, 'apps/desktop/snip-preload.cjs'), 'utf8');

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
    expect(page).toMatch(/var inPop = e\.target\.closest\('\.tb-pop'\);/);
    expect(page).toMatch(/if \(fly && fly\._pop && !inPop\) \{/);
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

describe('截图交互③ 图片翻译（拿图找大模型翻译 + 就地覆盖图层，对标微信，不再进会话）', () => {
  it('python：每行带外接框 w,h，并输出限边图尺寸 img_w/img_h', () => {
    expect(py).toMatch(/"img_w": int\(iw\)/);
    expect(py).toMatch(/"img_h": int\(ih\)/);
    expect(py).toMatch(/"w": round\(i\[4\] - i\[2\], 1\), "h": round\(i\[5\] - i\[3\], 1\)/);
  });
  it('server ocr.ts：OcrLine 带 x,y,w,h，结果带 imgW/imgH', () => {
    expect(ocrSvc).toMatch(/export interface OcrLine \{[\s\S]*x\?: number;[\s\S]*y\?: number;[\s\S]*w\?: number;[\s\S]*h\?: number;/);
    expect(ocrSvc).toMatch(/imgW: Number\(parsed\.img_w \|\| 0\)/);
    expect(ocrSvc).toMatch(/imgH: Number\(parsed\.img_h \|\| 0\)/);
  });
  it('server tools.ts：/ocr 透出 lines/img 尺寸；新增 /translate-lines 端点（一次性 LLM，失败逐行兜底）', () => {
    expect(ocrRoute).toMatch(/router\.post\('\/ocr'[\s\S]*lines: r\.lines, imgW: r\.imgW, imgH: r\.imgH/);
    expect(ocrRoute).toMatch(/router\.post\('\/translate-lines'/);
    expect(ocrRoute).toMatch(/loadModelRow\(userId/);
    expect(ocrRoute).toMatch(/chatViaRow\(model, \[\{ role: 'user', content: prompt \}\]/);
    expect(ocrRoute).toMatch(/function parseJsonStringArray\(content: string, fallback: string\[\]\)/);
    expect(ocrRoute).toMatch(/return fallback\.slice\(\);/);
  });
  it('desktop：ocrImageDataUrl 归一化 lines(nx/ny/nw/nh)；翻译分支就地回传，不再 sendAiRequestToChat/finishSnip', () => {
    expect(main).toMatch(/nx: imgW \? Math\.max\(0, Number\(l\.x \|\| 0\) \/ imgW\)/);
    expect(main).toMatch(/return \{ ok: true, text, provider: d\.provider \|\| '', table, qr, lines \}/);
    expect(main).toMatch(/async function translateLinesViaApi\(texts, target\)/);
    // 翻译分支：调用 translateLinesViaApi 并 send translated
    expect(main).toMatch(/const translations = await translateLinesViaApi\(texts, 'auto'\);/);
    expect(main).toMatch(/snip:ocr-result[\s\S]{0,220}translated,/);
    // 不再走会话/关窗
    expect(main).not.toMatch(/sendAiRequestToChat\(`\$\{label\}，只输出译文/);
    expect(main).not.toMatch(/finishSnip\(\{ ok: true, mode: 'ocr' \}\);/);
  });
  it('desktop：面板翻译就地回传 snip:translate-result', () => {
    expect(main).toMatch(/ipcMain\.on\('snip:translate-text', async \(_e, text\) => \{/);
    expect(main).toMatch(/_e\.sender\.send\('snip:translate-result'/);
    expect(preload).toMatch(/onTranslateResult: \(callback\) => \{ ipcRenderer\.on\('snip:translate-result'/);
  });
  it('overlay：renderTranslation 覆盖绘制（采样背景+绘制译文），onOcrResult 命中 translated 走覆盖，resetSession 清除', () => {
    expect(page).toMatch(/function renderTranslation\(translated\) \{/);
    expect(page).toMatch(/function clearTranslation\(\) \{/);
    expect(page).toMatch(/sctx\.drawImage\(freezeEl, fx \+ lx \* ratio, fy \+ ly \* ratio/);
    expect(page).toMatch(/var translated = Array\.isArray\(r\.translated\)[\s\S]{0,200}renderTranslation\(translated\);/);
    expect(page).toMatch(/hideLoading\(\); closeFlyouts\(\); clearTranslation\(\);/);
    expect(html).toMatch(/#transLayer \{[\s\S]*z-index: 5;[\s\S]*pointer-events: none;/);
  });
});
