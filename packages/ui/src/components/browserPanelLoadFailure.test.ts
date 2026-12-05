// 断网/加载失败不能只停掉转圈后留白 —— 防 2026-12-05 用户实报回归。
//
// 根因：
//   ① webview 的 `did-fail-load` 没有前端处理器；
//   ② `did-stop-loading` 会关闭 loading 遮罩，但不会留下任何错误信息；
//   ③ 旧 BrowserView 只在主进程调试缓存里记录 did-fail-load，崩溃上限时也明确“不新增可见 UI”。
//
// 修法：把主帧失败保存到对应 tab，视口内展示错误原因、目标 URL 和重试/回主页动作；
//      旧引擎通过 `browserView:loadFailed` 广播同一份错误。

import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const REPO = resolve(__dirname, '../../../..');
const PANEL = readFileSync(resolve(REPO, 'packages/ui/src/components/BrowserPanel.vue'), 'utf8');
const STORE = readFileSync(resolve(REPO, 'packages/ui/src/stores/browser.ts'), 'utf8');
const MAIN = readFileSync(resolve(REPO, 'apps/desktop/main.cjs'), 'utf8');
const PRELOAD = readFileSync(resolve(REPO, 'apps/desktop/preload.cjs'), 'utf8');

function fnSource(name: string): string {
  const start = PANEL.indexOf(`function ${name}(`);
  expect(start, `未找到 function ${name}(`).toBeGreaterThanOrEqual(0);
  let depth = 0;
  for (let i = PANEL.indexOf('{', start); i < PANEL.length; i++) {
    if (PANEL[i] === '{') depth++;
    else if (PANEL[i] === '}' && --depth === 0) return PANEL.slice(start, i + 1);
  }
  throw new Error(`function ${name} 大括号未配平`);
}

describe('内置浏览器加载失败必须可见', () => {
  it('webview 监听 did-fail-load，并忽略子帧与正常取消 ERR_ABORTED', () => {
    expect(PANEL).toContain('@did-fail-load="onWebviewFailed(t.id, $event)"');
    const body = fnSource('onWebviewFailed');
    expect(body).toContain('isMainFrame === false');
    expect(body).toContain('code === -3');
    expect(body).toContain('/ERR_ABORTED/i');
    expect(body).toContain('setBrowserLoadError');
  });

  it('失败信息保存在 tab 上，并立刻收起转圈', () => {
    expect(STORE).toMatch(/loadError\?: BrowserLoadError/);
    const body = fnSource('setBrowserLoadError');
    expect(body).toContain('tab.loadError =');
    expect(body).toContain('tab.loading = false');
    expect(body).toContain('loading.value = false');
  });

  it('视口显示可访问错误提示、目标地址与恢复动作', () => {
    expect(PANEL).toContain('v-if="activeTab?.loadError"');
    expect(PANEL).toContain('class="browser-load-error" role="alert"');
    expect(PANEL).toContain('loadErrorTitle(activeTab.loadError)');
    expect(PANEL).toContain('loadErrorDetail(activeTab.loadError)');
    expect(PANEL).toContain('activeTab.loadError.url');
    expect(PANEL).toContain('@click="retryLoadError"');
    expect(PANEL).toContain('@click="goHome"');
  });

  it('断网提示必须直说没有网络，而不是笼统的“打不开”', () => {
    expect(fnSource('loadErrorTitle')).toContain("'当前没有网络连接'");
    expect(fnSource('loadErrorDetail')).toContain('Wi-Fi');
  });

  it('超时、崩溃和成功加载都走同一套可见状态', () => {
    expect(PANEL).toMatch(/forceFinishLoading\([^)]*,\s*true\)/);
    const crashed = PANEL.slice(PANEL.indexOf('onCrashed?.'), PANEL.indexOf('onTabActivated?.'));
    expect(crashed).toContain("kind: 'crash'");
    expect(crashed).toContain('setBrowserLoadError');
    expect(PANEL).toMatch(/onLoaded\(aliveGuard[\s\S]{0,260}clearBrowserLoadError\(tid\)/);
  });

  it('旧 BrowserView 把主帧失败广播给前端，并在 preload 暴露订阅', () => {
    expect(MAIN).toContain("sendToTabOwner(tabId, 'browserView:loadFailed'");
    expect(MAIN).toContain('isMainFrame !== false && Number(code) !== -3');
    expect(PRELOAD).toContain("ipcRenderer.on('browserView:loadFailed'");
    expect(PRELOAD).toContain('onLoadFailed: (callback)');
    expect(PANEL).toContain('api.browserView.onLoadFailed?.');
  });
});
