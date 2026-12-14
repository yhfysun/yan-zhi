import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

/**
 * 截图 P0「止血」防回归测试（对标 PixPin 优化方案，2026-12-14）。
 *
 * 背景：用户实报「截图还是不好用」。读源码后定位到 8 条**确定问题**（不是功能缺失），
 * 每一条都能复现出「丢东西 / 报错误超时 / 时好时坏」的观感：
 *   P0-1 页面合成只给 2s，超时兜底交无标注裁剪图且**不报错** → 用户标的东西静默消失
 *   P0-2 页面 OCR 看门狗 20s，而主进程给服务端 45s → 识别成功却显示失败
 *   P0-3 服务端已算好的表格 rows 被丢掉 → PixPin 收费的「表格识别」我们零成本能追平
 *   P0-4 blur 即取消（只有 500ms 保护）→ 系统通知/输入法候选吞掉整轮框选与标注
 *   P0-5 resize（换屏/DPI）清空选区与标注
 *   P0-6 重框选即清标注，撤销找不回
 *   P0-7 框选期马赛克是灰块、成品才是真像素化（所见非所得）
 *   P0-8 冻结帧抓不到时静默降级 → 成图与框选时看到的不一致
 *
 * 沿用本仓既有做法（`snip-overlay-click-through.test.ts` / `screenshotHotkeyClipboard.test.ts`）：
 * 桌面端主进程与框选页都是纯脚本、无法 import，因此对**不变量**做源码断言钉住；
 * 有算法含量的部分（表格 Markdown 渲染）持逻辑副本做行为测试。
 */

const REPO_ROOT = path.resolve(__dirname, '../../..');
const mainSrc = fs.readFileSync(path.join(REPO_ROOT, 'apps/desktop/main.cjs'), 'utf8');
const pageSrc = fs.readFileSync(path.join(REPO_ROOT, 'apps/desktop/snip-overlay.js'), 'utf8');
const settingsSrc = fs.readFileSync(path.join(REPO_ROOT, 'packages/ui/src/stores/settings.ts'), 'utf8');
const settingsUiSrc = fs.readFileSync(path.join(REPO_ROOT, 'packages/ui/src/views/Settings.vue'), 'utf8');
const chatUiSrc = fs.readFileSync(path.join(REPO_ROOT, 'packages/ui/src/components/chat/ChatInputArea.vue'), 'utf8');

/** 截出 `marker` 之后 `length` 个字符的小片段，便于做局部断言 */
function sliceAfter(src: string, marker: string, length = 1600): string {
  const at = src.indexOf(marker);
  expect(at, `源码里应包含：${marker}`).toBeGreaterThanOrEqual(0);
  return src.slice(at, at + length);
}

describe('P0-1 合成超时不得静默丢掉用户标注', () => {
  it('页面合成窗口 ≥ 6s（旧的 2s 在 4K 屏经常不够）', () => {
    const m = mainSrc.match(/s\.composeTimer = setTimeout\(onComposeTimeout,\s*(\d+)\)/);
    expect(m, 'compose 超时应以 onComposeTimeout 挂载').not.toBeNull();
    expect(Number(m![1])).toBeGreaterThanOrEqual(6000);
    // 旧口径彻底移除：不允许再有「composeTimer … 2000」这种写法复活
    expect(mainSrc).not.toMatch(/composeTimer = setTimeout\([\s\S]{0,120},\s*2000\)/);
  });

  it('超时先重试一次，重发仍失败才降级，并把降级事实标出来', () => {
    const block = sliceAfter(mainSrc, 'const onComposeTimeout = () => {', 1400);
    expect(block).toContain('s.composeRetried');
    expect(block).toContain("send('snip:compose', retryPayload)");
    expect(block).toContain('s.composeDegraded = true');
  });

  it('每一次合成请求都复位降级/重试状态（否则上一轮的假告警会污染下一轮）', () => {
    const block = sliceAfter(mainSrc, 'function requestCompose(s, action, rect) {', 700);
    expect(block).toContain('s.composeDegraded = false');
    expect(block).toContain('s.composeRetried = false');
  });

  it('降级结果对三个出口都可见：confirm 带 warning，save / ocr 同样带上', () => {
    expect(mainSrc).toMatch(/finishSnip\(\{[^}]*warning: lostWarning/);
    expect(mainSrc).toMatch(/result = \{ ok: true, path: r\.filePath, warning: lostWarning \}/);
    expect(mainSrc).toMatch(/snip:ocr-result[\s\S]{0,200}warning: lostWarning/);
  });

  it('渲染层拿到 warning 必须提示用户，不能再静默', () => {
    expect(chatUiSrc).toMatch(/if \(res\.warning\) ElMessage\.warning/);
  });
});

describe('P0-2 OCR 看门狗与主进程同口径', () => {
  it('主进程给服务端的 OCR 超时（基线值，改动需同步页面看门狗）', () => {
    const m = mainSrc.match(/httpPostJson\(API_ORIGIN \+ '\/api\/tools\/ocr'[\s\S]{0,120}?(\d{4,6})\)/);
    expect(m, '应能在 main.cjs 找到 OCR 请求超时').not.toBeNull();
    expect(Number(m![1])).toBeGreaterThanOrEqual(30000);
  });

  it('页面看门狗不得早于主进程超时（识别成功却报失败 = 最伤信任）', () => {
    const m = pageSrc.match(/runOcr\._t = setTimeout\([\s\S]{0,600}?\},\s*(\d+)\)/);
    expect(m, 'runOcr 应挂看门狗 timer').not.toBeNull();
    const watchdog = Number(m![1]);
    const mainTimeout = Number(mainSrc.match(/httpPostJson\(API_ORIGIN \+ '\/api\/tools\/ocr'[\s\S]{0,120}?(\d{4,6})\)/)![1]);
    expect(watchdog).toBeGreaterThanOrEqual(mainTimeout);
  });

  it('结果回发时必须清掉看门狗，否则成功后还会补一条假超时', () => {
    const block = sliceAfter(pageSrc, 'window.snipAPI.onOcrResult(function (r) {', 400);
    expect(block).toMatch(/clearTimeout\(runOcr\._t\)/);
  });
});

describe('P0-3 服务端已算好的表格结构要透到截图面板', () => {
  /** 复制自 main.cjs 的 ocrRowsToMarkdown（页面/主进程无法 import，测试持有副本） */
  function ocrRowsToMarkdown(rows: unknown): string {
    try {
      if (!Array.isArray(rows) || rows.length < 2) return '';
      const grid = rows.map((r) => (Array.isArray(r) ? r.map((c: any) => String((c && c.text) || '').trim()) : []));
      const cols = grid.reduce((m: number, r: string[]) => Math.max(m, r.length), 0);
      const multi = grid.filter((r: string[]) => r.length >= 2).length;
      if (cols < 2 || multi < 2 || multi / grid.length < 0.4) return '';
      const pad = (cells: string[]) => {
        const a = cells.slice();
        while (a.length < cols) a.push('');
        return a.map((c) => c.replace(/\|/g, '\\|'));
      };
      const head = pad(grid[0]);
      const lines = ['| ' + head.join(' | ') + ' |', '| ' + head.map(() => '---').join(' | ') + ' |'];
      for (let i = 1; i < grid.length; i++) lines.push('| ' + pad(grid[i]).join(' | ') + ' |');
      return lines.join('\n');
    } catch {
      return '';
    }
  }
  const cell = (text: string) => ({ text, score: 1 });

  it('像表格 → 出 Markdown 表（含分隔行、缺列补空、竖线转义）', () => {
    const md = ocrRowsToMarkdown([
      [cell('项目'), cell('结果')],
      [cell('登录'), cell('通过')],
      [cell('导出'), cell('失败|超时')],
    ]);
    expect(md.split('\n')[0]).toBe('| 项目 | 结果 |');
    expect(md.split('\n')[1]).toBe('| --- | --- |');
    expect(md).toContain('| 导出 | 失败\\|超时 |');
  });

  it('短行补齐到同列数', () => {
    const md = ocrRowsToMarkdown([
      [cell('A'), cell('B'), cell('C')],
      [cell('1'), cell('2')],
    ]);
    expect(md.split('\n')[2]).toBe('| 1 | 2 |  |');
  });

  it('普通段落文字（每行一格）不当表格处理，返回空串', () => {
    expect(ocrRowsToMarkdown([[cell('第一行')], [cell('第二行')], [cell('第三行')]])).toBe('');
  });

  it('只有一行像表格（表头 + 乱序正文）也不硬凑', () => {
    expect(ocrRowsToMarkdown([[cell('a'), cell('b')], [cell('单格内容')], [cell('另一单格')], [cell('还是单格')]])).toBe('');
  });

  it('rows 少于 2 行 / 传非数组时安全返回空串', () => {
    expect(ocrRowsToMarkdown([[cell('only')]])).toBe('');
    expect(ocrRowsToMarkdown(null)).toBe('');
    expect(ocrRowsToMarkdown(undefined)).toBe('');
  });

  it('主进程把 table 透给面板，面板出现「复制为表格」按钮', () => {
    expect(mainSrc).toMatch(/const table = ocrRowsToMarkdown\(d\.rows\);/);
    expect(mainSrc).toMatch(/snip:ocr-result[\s\S]{0,200}table: r\.table/);
    expect(pageSrc).toContain("mk('复制为表格'");
    expect(pageSrc).toMatch(/showOcrPanel\(text, String\(r\.table \|\| ''\), qrList\)/);
  });

  it('服务端拼给模型看的「[表格结构：…]」块要从面板正文里摘掉', () => {
    expect(mainSrc).toContain("text.indexOf('\\n\\n[表格结构：')");
  });
});

describe('P0-4 失焦不再立即取消整轮框选', () => {
  const blurBlock = sliceAfter(mainSrc, "overlay.on('blur', () => {", 1800);

  it('blur 回调不再直接 finishSnip —— 必须先进延迟复查', () => {
    const firstFinish = blurBlock.indexOf('finishSnip({ ok: false, cancelled: true })');
    const firstTimeout = blurBlock.indexOf('setTimeout(');
    expect(firstTimeout, 'blur 应延迟复查焦点').toBeGreaterThan(-1);
    expect(firstFinish).toBeGreaterThan(firstTimeout);
  });

  it('复查焦点（窗口级 + webContents 级），焦点回来就保留会话', () => {
    expect(blurBlock).toContain('isFocused()');
    expect(blurBlock).toContain('webContents.isFocused()');
    expect(blurBlock).toContain('blur recovered');
  });

  it('探测异常时不取消（宁可留窗，也不丢用户已画的标注）', () => {
    expect(blurBlock).toMatch(/let focused = true;/);
  });

  it('支持设置项关闭：blurCancel === false 直接放行', () => {
    expect(blurBlock).toContain('s.blurCancel === false');
    expect(mainSrc).toMatch(/const blurCancel = !\(opts && opts\.blurCancel === false\)/);
    expect(mainSrc).toMatch(/snipSession = \{[\s\S]{0,400}blurCancel\s*[,}]/);
  });

  it('设置项存在且默认开（与历史行为一致）', () => {
    expect(settingsSrc).toContain('screenshotBlurCancel: boolean;');
    expect(settingsSrc).toContain('screenshotBlurCancel: true,');
    expect(settingsUiSrc).toContain('screenshotBlurCancel');
    expect(chatUiSrc).toContain('shotSettings.screenshotBlurCancel !== false');
  });
});

describe('P0-5 换屏 / DPI 变化不再清空选区与标注', () => {
  const resizeBlock = sliceAfter(pageSrc, "window.addEventListener('resize', function () {", 1400);

  it('按比例重映射选区与 ops，而不是无脑 clearSel', () => {
    expect(resizeBlock).toContain('showSel(L, T, W, H)');
    expect(resizeBlock).toContain('scaleOps(0, 0, sx, sy)');
    // 旧的一行式复位（「尺寸变了 → 整体复位」）必须消失
    expect(pageSrc).not.toMatch(/syncCanvas\(\);\s*\n\s*\/\/ 尺寸变了/);
    expect(pageSrc).not.toMatch(/addEventListener\('resize', function \(\) \{\s*syncCanvas\(\);\s*if \(hasSel \|\| ops\.length\) clearSel\(\);/);
  });

  it('重映射比例不可用（拿不到有效尺寸）时才复位，属安全兜底', () => {
    expect(resizeBlock).toContain('isFinite(lx)');
    expect(resizeBlock).toContain('if (!usable || (!hadSel && !hadOps))');
  });

  it('记录上一轮逻辑/物理尺寸，供 DPI 变化时换算', () => {
    expect(pageSrc).toContain('var lastWinW = Math.max(1, window.innerWidth)');
    expect(pageSrc).toMatch(/lastPhysW = ink\.width; lastPhysH = ink\.height;/);
  });
});

describe('P0-6 误触重框选不再永久丢标注', () => {
  it('清空标注统一走快照入口 snapshotOps', () => {
    expect(pageSrc).toMatch(/function snapshotOps\(\) \{/);
    expect(pageSrc).toMatch(/dragging = true; hasSel = false;\n\s*if \(ops\.length\) snapshotOps\(\);/);
    // 旧的裸清空写法在框选流程里不应再存在（resetSession 的硬复位除外）
    expect(pageSrc).not.toContain('if (ops.length) { ops = []; redraw(); }');
    expect(pageSrc).not.toMatch(/var wh = Math\.min\(target\.height[\s\S]{0,120}ops = \[\]; redraw\(\);/);
  });

  it('撤销在当前批撤完后，能整批恢复上一轮标注', () => {
    expect(pageSrc).toMatch(/else if \(batches\.length\) \{ ops = batches\.pop\(\); redraw\(\);/);
  });

  it('快照数量有上限（框选窗常驻，不能无限堆内存）', () => {
    expect(pageSrc).toMatch(/if \(batches\.length > (\d+)\) batches\.shift\(\);/);
    expect(Number(pageSrc.match(/if \(batches\.length > (\d+)\) batches\.shift\(\);/)![1])).toBeLessThanOrEqual(20);
  });

  it('新一轮会话把快照一并清空（不把上一轮的标注漏进下一轮）', () => {
    expect(pageSrc).toMatch(/ops = \[\]; batches = \[\];/);
  });
});

describe('P0-7 框选期马赛克所见即所得', () => {
  it('冻结帧加载完即成为框选期底图（不再只有合成阶段有）', () => {
    expect(pageSrc).toMatch(/freezeEl\.addEventListener\('load', function \(\) \{/);
    expect(pageSrc).toMatch(/setMosaicBase\(freezeEl, ink\.width, ink\.height\)/);
  });

  it('合成用干净全屏帧做底图，之后恢复冻结帧，继续编辑仍是真马赛克', () => {
    expect(pageSrc).toMatch(/setMosaicBase\(im, ink\.width \|\| im\.naturalWidth, ink\.height \|\| im\.naturalHeight\)/);
    const composeBlock = sliceAfter(pageSrc, 'window.snipAPI.onCompose(function (info) {', 1400);
    expect(composeBlock).toContain('refreshMosaicBase();');
    // 旧的裸赋值口径已收敛到 setMosaicBase
    expect(pageSrc).not.toMatch(/^\s*mosaicBase = (im|null);/m);
  });

  it('底图与坐标空间尺寸不一致时按比例换算源矩形（DPI/跨屏兜底）', () => {
    expect(pageSrc).toMatch(/function mosaicRatio\(\) \{/);
    expect(pageSrc).toMatch(/var ratio = mosaicRatio\(\);/);
    expect(pageSrc).toMatch(/stampMosaic\(ctx, op\.points\[i - 1\], op\.points\[i\], tile, ratio\)/);
  });

  it('没有冻结帧（P0-8 降级态）才退回灰块示意', () => {
    // 灰块分支保留，但只在 mosaicBase 为空时走（即无冻结帧）
    expect(pageSrc).toMatch(/if \(mosaicBase\) \{[\s\S]{0,220}\} else \{\s*ctx\.fillStyle = 'rgba\(128, 128, 128, 0\.55\)';/);
    // 冻结帧被撤掉时底图同步清空
    expect(pageSrc).toMatch(/freezeEl\.style\.display = 'none';\s*setMosaicBase\(null, 0, 0\);/);
    // 底图只在「有冻结帧 + 画布已就绪」时启用
    expect(pageSrc).toMatch(/function refreshMosaicBase\(\) \{[\s\S]{0,240}naturalWidth[\s\S]{0,40}> 0 && ink\.width > 0/);
  });
});

describe('P0-8 冻结帧缺失不再静默', () => {
  it('主进程缺帧时落日志（便于统计发生率）并把 frozen 一起下发', () => {
    expect(mainSrc).toContain("snipLog('WARN freeze frame unavailable, live background fallback')");
    expect(mainSrc).toMatch(/send\('snip:freeze', \{ frameUrl: baseUrl, frozen: !!baseUrl \}\)/);
  });

  it('页面在无冻结帧时明确提示成图口径可能与框选不同', () => {
    expect(pageSrc).toContain('if (info && info.frozen === false) {');
    expect(pageSrc).toMatch(/showNotice\('画面未能冻结/);
  });
});
