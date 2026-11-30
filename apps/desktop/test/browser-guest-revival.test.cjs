/**
 * 应用级浏览器跨面板卸载保活回归测试。
 *
 * 实报时序（2026-11-30 日志）：
 *   - 任务仍在跑，主进程连续广播 tab-8/tab-9/tab-10，但 BrowserPanel 已卸载；
 *   - 后续 get_page_content 全部报 “<webview> 尚未就绪”；
 *   - 面板重挂后短暂恢复，渲染层再次重载又丢失 guest。
 *
 * 根因有两层：
 *   ① BrowserPanel 卸载时对 preview 调 closeAllTabs，连主进程 tab/锚一起删；
 *   ② 非 navigate 动作发现 guest 已死时只等 3 秒，不请求渲染层重建。
 */
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const DESKTOP = path.resolve(__dirname, '..');
const UI = path.resolve(DESKTOP, '..', '..', 'packages', 'ui', 'src', 'components', 'BrowserPanel.vue');
const APP = path.resolve(DESKTOP, '..', '..', 'packages', 'ui', 'src', 'App.vue');
const PREVIEW = path.resolve(DESKTOP, '..', '..', 'packages', 'ui', 'src', 'components', 'chat', 'ChatPreviewPane.vue');
const RUNTIME_STORE = path.resolve(DESKTOP, '..', '..', 'packages', 'ui', 'src', 'stores', 'browser-runtime.ts');
const BACKSLASH = String.fromCharCode(92);

function read(file) {
  return fs.readFileSync(file, 'utf8');
}

function functionBody(src, name, nextMarker) {
  const start = src.indexOf(`async function ${name}(`);
  assert.ok(start >= 0, `缺少 async function ${name}`);
  const end = nextMarker ? src.indexOf(nextMarker, start) : src.length;
  assert.ok(end > start, `找不到 ${name} 的结束边界`);
  return src.slice(start, end);
}

test('★★★ 主进程会为仍然存在的 webview tab 重播 tabCreated 并等待 guest', () => {
  const src = read(path.join(DESKTOP, 'main.cjs'));
  const body = functionBody(src, 'reviveWebviewGuest', 'const sleepMs =');
  assert.match(body, /webviewTabs\.get\(tid\)/);
  assert.match(body, /sendToTabOwner\(tid,\s*'browserView:tabCreated'/);
  assert.match(body, /waitForGuest\(tid/);
  assert.match(body, /broadcastTabUrl\.get\(tid\)\s*\|\|\s*meta\.url/);
});

test('★★★ 非 navigate 动作在 guest 丢失后会走重建路径', () => {
  const src = read(path.join(DESKTOP, 'main.cjs'));
  const marker = "wc = await ensureGuest(tabId || activeTabId, 3000);";
  const start = src.indexOf(marker);
  assert.ok(start >= 0, '找不到 webview ensureGuest 入口');
  const body = src.slice(start, start + 900);
  assert.match(body, /action !== 'navigate'/);
  assert.match(body, /webviewTabs\.has\(String\(tabId\)\)/);
  assert.match(body, /reviveWebviewGuest\(tabId,\s*30000\)/);
});

test(`★★★ preview 面板卸载不得关闭应用级浏览器 tab`, () => {
  const src = read(UI);
  const start = src.lastIndexOf('onUnmounted(() => {');
  assert.ok(start >= 0, '找不到 BrowserPanel onUnmounted');
  const end = src.indexOf('</script>', start);
  const body = src.slice(start, end);
  assert.doesNotMatch(
    body.replace(new RegExp(BACKSLASH + 's+', 'g'), ' '),
    /browserScope\s*===\s*'preview'[\s\S]*?closeAllTabs/,
    'preview 随面板卸载 closeAllTabs 会删除主进程 tab 与流锚，任务无法续跑',
  );
  assert.match(body, /browserScope\.startsWith\('learning-reader'\)/);
});

test('★★★ BrowserPanel 必须在 App 根层常驻，右栏只保留占位矩形', () => {
  const app = read(APP);
  const preview = read(PREVIEW);
  const runtime = read(RUNTIME_STORE);
  assert.match(app, /class="app-browser-runtime"/);
  assert.match(app, /<BrowserPanel\s+:scope="'preview'"\s*\/>/);
  assert.doesNotMatch(preview, /import BrowserPanel from/);
  assert.match(preview, /ref="browserRuntimeSlot"/);
  assert.match(preview, /browserRuntimeStore\.showFor\(browserRuntimeSlot\.value\)/);
  assert.match(runtime, /visible\.value = false/);
  assert.doesNotMatch(app, /\.app-browser-runtime[^{]*\{[^}]*display:\s*none/s);
});
