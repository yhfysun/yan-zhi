import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

/**
 * 截图 P3-3「识别二维码」防回归测试（对标 PixPin，2026-12-14）。
 *
 * 零新依赖：OCR 脚本本就 import cv2 读图，OpenCV 自带 QRCodeDetector，
 * 直接复用它一次拿全图中的二维码（多码优先，回落单码，fail-open）。
 *
 * 链路：ocr_rapid.py(cv2 解码) → services/ocr.ts(qr 字段) → routes/tools.ts(/ocr 透出)
 *       → main.cjs ocrImageDataUrl(规整 qr) → snip:ocr-result → snip-overlay 面板(复制/打开)
 *       → snip:open-url（主进程 isSafeExternalUrl 白名单，仅 http/https）。
 *
 * 跨 5 个文件、且 python/electron 无法在本进程实跑，按本仓库既有约定用源码断言守住接线。
 */

const ROOT = path.resolve(__dirname, '../../..');
const read = (...p: string[]) => fs.readFileSync(path.join(ROOT, ...p), 'utf8');

const py = read('packages/core/src/tool/builtin/python-scripts/ocr_rapid.py');
const ocrSvc = read('apps/server/src/services/ocr.ts');
const ocrRoute = read('apps/server/src/routes/tools.ts');
const main = read('apps/desktop/main.cjs');
const overlay = read('apps/desktop/snip-overlay.js');
const preload = read('apps/desktop/snip-preload.cjs');
const html = read('apps/desktop/snip-overlay.html');

describe('P3-3 二维码识别 · python 解码', () => {
  it('用 cv2.QRCodeDetector，多码优先回落单码，全程 fail-open', () => {
    expect(py).toMatch(/def detect_qr\(img\):/);
    expect(py).toContain('cv2.QRCodeDetector()');
    expect(py).toContain('detectAndDecodeMulti');
    expect(py).toContain('detectAndDecode');
    // fail-open：解码异常返回空，绝不抛出拖垮主 OCR
    expect(py).toMatch(/except Exception:[\s\S]{0,140}return \[\]/);
  });
  it('main() 把 qr 放进输出 JSON（与 text/rows 同级）', () => {
    expect(py).toMatch(/qr = detect_qr\(img\)/);
    expect(py).toMatch(/"qr": qr,/);
  });
});

describe('P3-3 二维码识别 · 服务端透出', () => {
  it('OcrResult / RapidOcrOutput 带 qr 字段，runOcr 与 /ocr 路由都透出', () => {
    expect(ocrSvc).toMatch(/qr\?: OcrQr\[\]/);
    expect(ocrSvc).toMatch(/qr: OcrQr\[\];/);
    // 过滤空 text 的命中，规整成 [{text}]
    expect(ocrSvc).toMatch(/Array\.isArray\(parsed\.qr\)[\s\S]{0,120}String\(q\.text \|\| ''\)\.trim\(\)/);
    expect(ocrSvc).toMatch(/return \{ text: r\.text, confidence: r\.confidence, provider: 'rapidocr', lines: r\.lines, rows: r\.rows, qr: r\.qr \}/);
    expect(ocrRoute).toMatch(/qr: r\.qr, lines: r\.lines, imgW: r\.imgW, imgH: r\.imgH \}/);
  });
});

describe('P3-3 二维码识别 · 桌面合成与面板', () => {
  it('ocrImageDataUrl 规整 qr（trim + 去空）并随结果返回', () => {
    expect(main).toMatch(/Array\.isArray\(d\.qr\)/);
    expect(main).toMatch(/\.map\(\(text\) => \(\{ text \}\)\)/);
    expect(main).toMatch(/return \{ ok: true, text, provider: d\.provider \|\| '', table, qr, lines \}/);
  });
  it('snip:ocr-result 把 qr 下发到框选窗', () => {
    expect(main).toMatch(/snip:ocr-result[\s\S]{0,160}qr: r\.qr \|\| \[\]/);
  });
  it('面板识别到二维码时列出内容并给「复制」，http(s) 才给「打开」', () => {
    expect(overlay).toMatch(/function showOcrPanel\(text, table, qr, translated\) \{/);
    expect(overlay).toContain("cap.textContent = '二维码 '");
    expect(overlay).toMatch(/window\.snipAPI\.copyText\(t\)/);
    expect(overlay).toMatch(/test\(t\) && window\.snipAPI\.openUrl/);
    // 纯二维码、无文字时也要能出面板（不再直接 bail「没有识别到文字」）
    expect(overlay).toMatch(/if \(!text && !qrList\.length\)/);
    expect(overlay).toMatch(/showOcrPanel\(text, String\(r\.table \|\| ''\), qrList\)/);
  });
  it('openUrl 经 preload 桥，主进程用 isSafeExternalUrl 白名单守门', () => {
    expect(preload).toMatch(/openUrl: \(url\) => ipcRenderer\.send\('snip:open-url'/);
    expect(main).toMatch(/ipcMain\.on\('snip:open-url'/);
    const handler = main.slice(main.indexOf("ipcMain.on('snip:open-url'"), main.indexOf("ipcMain.on('snip:open-url'") + 400);
    expect(handler).toContain('isSafeExternalUrl(u)');
    expect(handler).toMatch(/return;[\s\S]{0,40}shell\.openExternal\(u\)/);
  });
  it('面板二维码区块有配套样式（.ocr-qr）', () => {
    expect(html).toContain('.ocr-qr');
    expect(html).toContain('.ocr-qr-row');
  });
});
