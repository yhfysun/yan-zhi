import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const PANEL = readFileSync(resolve(__dirname, 'BrowserPanel.vue'), 'utf8');

/** 取 onMounted(async ...) 主体（到 fetchData 行为止） */
function mountedBody(): string {
  const start = PANEL.indexOf('onMounted(async () => {', PANEL.indexOf('const isElectron'));
  const end = PANEL.indexOf('try { fetchData(); }', start);
  expect(start).toBeGreaterThan(-1);
  expect(end).toBeGreaterThan(start);
  return PANEL.slice(start, end);
}

describe('BrowserPanel 阅读器初始导航（2026-12-12 Feedbooks 停起始页修复）', () => {
  it('webview 引擎不再提前 return 跳过 tab 恢复链与 initialUrl 导航', () => {
    // 逐行检查：不存在非注释的 `if (isWebviewEngine.value) return;`（注释里的历史引用除外）
    const offenders = PANEL.split('\n')
      .filter((line) => /if \(isWebviewEngine\.value\) return;/.test(line))
      .filter((line) => !line.includes('此处原为') && !line.trim().startsWith('//'));
    expect(offenders).toEqual([]);
    // bounds 同步段被 if 包住而不是 return 短路（ResizeObserver 定义跟随该守卫）
    const guard = PANEL.indexOf('if (!isWebviewEngine.value) {', PANEL.indexOf('onMounted(async'));
    expect(guard).toBeGreaterThan(-1);
    const block = PANEL.slice(guard, guard + 600);
    expect(block).toContain('new ResizeObserver');
    expect(block).toContain('syncBrowserViewBounds()');
  });

  it('initialUrl 导航在挂载主链内 await 执行，而非 nextTick fire-and-forget', () => {
    const body = mountedBody();
    expect(body).toMatch(/await nextTick\(\);\s*\n\s*if \(componentAlive\) openSite\(initUrl\);/);
    expect(body).not.toMatch(/nextTick\(\(\) => openSite\(initUrl\)\)/);
  });

  it('修复说明注释在位（防止回退）', () => {
    expect(PANEL).toContain('Feedbooks 等外部书源打开停起始页的根因');
    expect(PANEL).toContain('改为挂载链内 await 直调');
  });
});
