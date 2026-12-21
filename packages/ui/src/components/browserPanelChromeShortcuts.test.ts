// 浏览器 Chrome 化快捷键 / 清理缓存 / 页内查找 的守门测试（2026-12-20，P0 普通浏览器基线）。
//
// 要防的回归有三类，都是这个项目历史上真踩过的：
//   ① 「焦点在网页里 → 应用收不到按键」：快捷键必须挂在 **guest 的 before-input-event** 上，
//      只在渲染层 window 监听 keydown 等于没有（当初"浏览器没有快捷键"就是这个原因）。
//   ② 两引擎平行实现漂移：webview 与 BrowserView 必须共用**同一个** attach 入口，
//      否则又会出现"换个入口功能就没了"（见 docs/browser-webview-migration-plan.md）。
//   ③ 清缓存把登录态清掉 / 与页面加载并发导致 ERR_ABORTED 黑屏：语义边界要钉死。
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const REPO = resolve(__dirname, '../../../..');
const PANEL = readFileSync(resolve(REPO, 'packages/ui/src/components/BrowserPanel.vue'), 'utf8');
const MAIN = readFileSync(resolve(REPO, 'apps/desktop/main.cjs'), 'utf8');
const STORE = readFileSync(resolve(REPO, 'packages/ui/src/stores/browser.ts'), 'utf8');
const PRELOAD = readFileSync(resolve(REPO, 'apps/desktop/preload.cjs'), 'utf8');

describe('① 主进程：guest 焦点下的浏览器快捷键', () => {
  it('attachBrowserChromeShortcuts 只有一份实现', () => {
    expect((MAIN.match(/function attachBrowserChromeShortcuts\(/g) || []).length).toBe(1);
  });

  it('★★★ 两引擎都必须挂上（缺任一边 = 换个入口快捷键就失效）', () => {
    const calls = MAIN.match(/attachBrowserChromeShortcuts\(wc, tabId\)/g) || [];
    expect(calls.length, `attach 调用点 ${calls.length} 处，应为 2（BrowserView + webview 注册）`)
      .toBeGreaterThanOrEqual(2);
  });

  it('拦截点是 guest 的 before-input-event，并回送命令给宿主渲染层', () => {
    const at = MAIN.indexOf('function attachBrowserChromeShortcuts(');
    const body = MAIN.slice(at, at + 3000);
    expect(body).toContain("wc.on('before-input-event'");
    expect(body).toContain('sendBrowserShortcut(host, tabId, cmd');
    expect(MAIN).toContain("host.send('browser:chromeShortcut'");
    // Esc 只转发不拦截（页面自己的 Esc 语义要保留）
    expect(body).toContain('host-escape');
    expect(body).toContain("send('browserView:hostEsc', tabId)");
  });

  it('渲染层不可用时导航类动作主进程兜底（不退化成"按了没反应"）', () => {
    const at = MAIN.indexOf('function attachBrowserChromeShortcuts(');
    const body = MAIN.slice(at, at + 3200);
    expect(body).toContain('reloadIgnoringCache()');
    expect(body).toMatch(/else if \(cmd === 'back'\)/);
  });

  it('命令映射覆盖 Chrome 常用键，且不劫持编辑类组合键', () => {
    const at = MAIN.indexOf('function mapBrowserChromeShortcut(');
    expect(at).toBeGreaterThanOrEqual(0);
    const body = MAIN.slice(at, at + 1600);
    for (const k of ["'new-tab'", "'close-tab'", "'restore-tab'", "'focus-address'", "'reload-bypass-cache'", "'find'", "'clear-cache'", "'history'", "'bookmark'", 'switch-tab:']) {
      expect(body, `★ 缺 Chrome 快捷键映射 ${k}`).toContain(k);
    }
    // Ctrl+C/V/X/A/Z 必须留给页面
    for (const k of ["key === 'c'", "key === 'v'", "key === 'a'", "key === 'z'"]) {
      expect(body, `★ 不该劫持页面编辑键 ${k}`).not.toContain(k);
    }
  });
});

describe('② 清理缓存：只清缓存、不动登录态', () => {
  it('browser:clearCache 走 session.clearCache，绝不清 cookie/localStorage', () => {
    const at = MAIN.indexOf("ipcMain.handle('browser:clearCache'");
    expect(at).toBeGreaterThanOrEqual(0);
    const body = MAIN.slice(at, at + 900);
    expect(body).toContain('clearCache()');
    expect(body, '★ 清缓存通道里出现了清存储数据的调用（会掉登录态）').not.toMatch(/clearStorageData|clearCache\(\s*\{\s*supportOnlyCookies/);
    expect(body).toContain('persist:');
  });

  it('渲染层入口是 clearCache(partition)，且不在清理后自动重载（防 ERR_ABORTED 黑屏）', () => {
    expect(PRELOAD).toContain("ipcRenderer.invoke('browser:clearCache', { partition })");
    const at = PANEL.indexOf('async function clearBrowserCache(');
    expect(at).toBeGreaterThanOrEqual(0);
    const body = PANEL.slice(at, at + 1100);
    expect(body).toContain('已清理浏览器缓存');
    expect(body, '★ clearCache 与页面加载并发会 ERR_ABORTED 黑屏，不能自动刷').not.toMatch(/await clearBrowserCache[\s\S]{0,200}refresh\(\)/);
  });

  it('菜单里有「清理缓存（不影响登录）」并标了 Ctrl Shift Del', () => {
    expect(PANEL).toContain('command="clear-cache"');
    expect(PANEL).toContain('清理缓存（不影响登录）');
    expect(PANEL).toContain('Ctrl Shift Del');
  });
});

describe('③ 渲染层：两条焦点路径同一个执行器', () => {
  it('applyBrowserCommand 是唯一执行器，菜单与快捷键都落到它', () => {
    expect(PANEL).toMatch(/async function applyBrowserCommand\(cmd: string\)/);
    const at = PANEL.indexOf('function onMenuCommand(');
    expect(at).toBeGreaterThanOrEqual(0);
    expect(PANEL.slice(at, at + 900)).toContain('applyBrowserCommand(');
    expect(PANEL).toContain("void applyBrowserCommand(cmd);");
  });

  it('★★★ guest 命令按 tabId 归属分发（preview 与 /browser 两实例并存时不互抢）', () => {
    const at = PANEL.indexOf('api.browserView.onChromeShortcut');
    expect(at, '★ 未找到 onChromeShortcut 订阅点（注释里提的不算）').toBeGreaterThanOrEqual(0);
    const seg = PANEL.slice(at, at + 460);
    expect(seg).toContain('trackIpc(');
    expect(seg).toContain('aliveGuard(');
    expect(seg).toMatch(/tabs\.value\.some\(t => t\.id === tid\)/);
  });

  it('★★★ 宿主侧还要文档级兜住（焦点在 body/空白处时 shell 收不到 keydown）', () => {
    expect(PANEL).toContain("document.addEventListener('keydown', onBrowserDocKeydown)");
    expect(PANEL, '★ 只加不删 = 面板收起后仍在抢全局按键').toContain("document.removeEventListener('keydown', onBrowserDocKeydown)");
    // 三道闸门：面板可见 + 浏览器外可编辑元素不抢 + 交给统一执行器
    const at = PANEL.indexOf('function onBrowserDocKeydown(');
    expect(at).toBeGreaterThanOrEqual(0);
    const body = PANEL.slice(at, at + 900);
    expect(body).toContain('browserPanelVisible()');
    expect(body).toContain("t.tagName === 'INPUT'");
    expect(body).toContain('applyBrowserCommand(cmd)');
    // 注册必须早于任何 await（与 IPC 注册同一原则）
    const mountAt = PANEL.indexOf("document.addEventListener('keydown', onBrowserDocKeydown)");
    expect(mountAt, '★ 未在 onMounted 里注册').toBeGreaterThan(PANEL.indexOf('componentAlive = true;'));
  });

  it('宿主侧焦点走 onShellKeydown 的同一映射', () => {
    expect(PANEL).toContain('function mapHostShortcut(');
    const at = PANEL.indexOf('function onShellKeydown(');
    const body = PANEL.slice(at, at + 1400);
    expect(body).toContain('mapHostShortcut(e)');
    expect(body).toContain('applyBrowserCommand(cmd)');
    // 查找条打开时 Esc 先关查找条
    expect(body).toContain('closeFind()');
  });

  it('Ctrl+Shift+T 有来源：关标签时记下 url', () => {
    const at = PANEL.indexOf('async function closeTab(');
    const body = PANEL.slice(at, at + 700);
    expect(body).toContain('closedTabs.push(');
    expect(PANEL).toContain('function restoreClosedTab(');
  });
});

describe('④ 停止加载 / 强制刷新 / 页内查找', () => {
  it('reload 支持 ignoreCache，两引擎都生效', () => {
    const at = MAIN.indexOf("ipcMain.handle('browserView:reload'");
    expect(at).toBeGreaterThanOrEqual(0);
    const body = MAIN.slice(at, at + 900);
    expect((body.match(/reloadIgnoringCache\(\)/g) || []).length, '★ 只有一边支持强刷').toBeGreaterThanOrEqual(2);
  });

  it('加载中刷新键变「停止」（browserView:stop 在主进程存在）', () => {
    expect(MAIN).toContain("ipcMain.handle('browserView:stop'");
    expect(PRELOAD).toContain("ipcRenderer.invoke('browserView:stop', tabId)");
    expect(PANEL).toMatch(/v-if="!loading" class="nav-btn" @click="refresh"/);
    expect(PANEL).toMatch(/v-else class="nav-btn" @click="stopLoad"/);
  });

  it('页内查找用原生 findInPage（不是自建 DOM 高亮），并回命中数', () => {
    const at = MAIN.indexOf('function findInGuest(');
    expect(at).toBeGreaterThanOrEqual(0);
    const body = MAIN.slice(at, at + 1200);
    expect(body).toContain('findInPage(');
    expect(body).toContain('stopFindInPage');
    expect(PANEL).toContain('class="find-bar"');
    expect(PANEL).toContain('findCountText');
  });
});

describe('⑥ 肉眼可见的 Chrome 化（2026-12-20 第二轮：用户口径「感觉没啥变化」）', () => {
  it('★★★ 标签条常驻（此前单标签整条隐藏 ⇒ 看起来"没有标签能力"）', () => {
    expect(PANEL).toMatch(/v-if="tabs\.length > 0" class="browser-tabbar"/);
    expect(PANEL, '★ 又改回单标签藏 tabbar 了').not.toMatch(/v-if="tabs\.length > 1 \|\| browserExpanded" class="browser-tabbar"/);
  });

  it('★★★ 真站点图标：webview 事件 → tab.favicon → 标签页与地址栏都用它', () => {
    expect(PANEL).toContain('@page-favicon-updated="onWebviewFavicon(t.id, $event)"');
    expect(PANEL).toContain('function onWebviewFavicon(');
    expect(PANEL).toContain('class="tab-favicon-img"');
    expect(PANEL).toContain('class="url-favicon"');
    expect(STORE, '★ BrowserTab 上没有 favicon 字段（图标无处存）').toContain('favicon?: string');
    // 图标加载失败必须回退，不留裂图
    expect(PANEL).toContain('@error="onFaviconError(tab)"');
  });

  it('★ 标签页 Chrome 肌肉记忆：中键关闭、双击关闭、关闭按钮常驻', () => {
    expect(PANEL).toContain('@auxclick="onTabAuxClick(tab.id, $event)"');
    expect(PANEL).toContain('@dblclick="closeTab(tab.id)"');
    expect(PANEL).toMatch(/class="tab-close"[\s\S]{0,80}title="关闭标签页 \(Ctrl\+W\)"/);
    expect(PANEL, '★ 关闭按钮又按标签数条件隐藏了').not.toMatch(/class="tab-close"[\s\S]{0,120}v-if="tabs\.length > 1"/);
  });

  it('★★★ AI 侧边栏默认常驻，且"用户主动关过"必须被尊重', () => {
    expect(PANEL).toContain('function readPageChatOpenPref(');
    // 不能用一次性迁移标记：面板挂在 App 根层，切路由不重挂 setup（真机实测 writes 为空）
    expect(PANEL, '★ 又用一次性迁移标记了（对存量档案无效）').not.toContain('sidebarDefaultV2');
    expect(PANEL).toContain('yz:browser:sidebarUserChoice');
    expect(PANEL).toContain("if (localStorage.getItem(SIDEBAR_USER_CHOICE) !== '1') return true;");
    // 标记只由唯一的开关入口写入
    const at = PANEL.indexOf('function setPageChatOpen(');
    expect(PANEL.slice(at, at + 400)).toContain("localStorage.setItem(SIDEBAR_USER_CHOICE, '1')");
    expect((PANEL.match(/function setPageChatOpen\(/g) || []).length, '★ 出现两份 setPageChatOpen（重复声明）').toBe(1);
  });
});

describe('⑦ 工具栏布局收口（2026-12-20 用户口径「布局不优化？」）', () => {
  it('★★★ 一级工具栏只留 后退/前进/刷新 + 地址栏 + 收藏 + AI + 全屏 + ⋮，撤下主页/沉浸/批注/内联+', () => {
    const toolbar = PANEL.slice(PANEL.indexOf('<div class="browser-toolbar"'), PANEL.indexOf('</el-dropdown>', PANEL.indexOf('browser-more-popper')) + 16);
    expect(toolbar, '★ 主页按钮又回到一级工具栏').not.toContain('@click="goHome"');
    expect(toolbar, '★ 沉浸按钮又回到一级工具栏').not.toContain('immersive-btn');
    expect(toolbar, '★ 批注按钮又回到一级工具栏（与 ⋮ 重复）').not.toContain('annotation-btn');
    expect(toolbar, '★ 内联 + 与标签条 + 重复').not.toContain('tab-new-inline');
    expect(toolbar).toContain('class="url-bar"');
    expect(toolbar).toContain('handoff-btn');
  });

  it('★★★ 撤下的入口必须在 ⋮ 里有等价命令（不能砍功能）', () => {
    expect(PANEL).toContain('command="home"');
    expect(PANEL).toContain('command="immersive"');
    expect(PANEL).toContain('command="annotation"');
    const at = PANEL.indexOf('function onMenuCommand(');
    const body = PANEL.slice(at, at + 1200);
    expect(body).toContain("cmd === 'home'");
    expect(body).toContain("cmd === 'immersive'");
    expect(body).toContain('goHome()');
    expect(body).toContain('toggleImmersive()');
  });

  it('★★★ 查找条必须是"浮在网页上的实心卡片"（真机截图实测过与站点顶栏糊在一起）', () => {
    const at = PANEL.indexOf('.find-bar {');
    expect(at).toBeGreaterThanOrEqual(0);
    const css = PANEL.slice(at, at + 700);
    expect(css).toContain('z-index: 20');                 // 盖过绝对定位铺满的 webview
    expect(css, '★ 查找条背景必须用实心 overlay token（--el-bg-color 在皮肤下带 alpha，会透出网页内容）')
      .toContain('background: var(--el-bg-color-overlay, #fff)');
    expect(css).toContain('box-shadow');
    expect(css).toContain('flex-wrap: nowrap');           // 不许换行挤压
    expect(PANEL.slice(PANEL.indexOf('.find-count {'), PANEL.indexOf('.find-count {') + 200)).toContain('flex: 0 0 62px');
    // 窄面板改贴底部，避开网页自身顶部导航
    expect(PANEL).toMatch(/@container browser-panel \(max-width: 560px\) \{[\s\S]{0,160}\.find-bar \{ top: auto; bottom: 14px/);
  });

  it('★ 标签条常驻后要有分层与合理宽度（单标签不能像小圆片）', () => {
    // 锚到"基础布局"那条规则（文件末尾皮肤接管段还有同名选择器，不能拿第一个 indexOf 就当它）
    const at = PANEL.search(/\.browser-tabbar \{\s*\n\s*display: flex/);
    expect(at, '★ 找不到 .browser-tabbar 的基础布局规则').toBeGreaterThanOrEqual(0);
    expect(PANEL.slice(at, at + 400)).toContain('border-bottom');
    const ti = PANEL.search(/\.tab-item \{\s*\n\s*display: inline-flex/);
    expect(ti).toBeGreaterThanOrEqual(0);
    expect(PANEL.slice(ti, ti + 400)).toContain('min-width: 132px');
  });
});

describe('⑧ 页内右键 + 划词 AI 浮条（2026-12-20，交互层）', () => {
  it('★★★ 右键上下文来自主进程 guest 的 context-menu 事件（渲染层拿不到）', () => {
    const at = MAIN.indexOf('function attachBrowserChromeShortcuts(');
    const body = MAIN.slice(at, at + 1800);
    expect(body).toContain("wc.on('context-menu'");
    expect(body, '★ 不该 preventDefault 掉 Chromium 默认行为').not.toMatch(/context-menu[\s\S]{0,200}event\.preventDefault/);
    expect(MAIN).toContain("host.send('browser:contextMenu', tabId");
    // 必须带 AI 浮条/菜单需要的字段
    for (const k of ['linkURL', 'srcURL', 'mediaType', 'selectionText', 'isEditable', 'editFlags']) {
      expect(body, `★ 缺 ${k}`).toContain(k);
    }
  });

  it('★★★ 剪贴板/全选走主进程 webContents（execCommand 从 IPC 进来没有用户手势会静默失败）', () => {
    const at = MAIN.indexOf("ipcMain.handle('browser:guestEdit'");
    expect(at).toBeGreaterThanOrEqual(0);
    const body = MAIN.slice(at, at + 700);
    expect(body).toContain("['copy', 'cut', 'paste', 'selectAll', 'undo', 'redo']");
    expect(body, '★ 白名单外的 op 必须拒绝').toContain('不支持的操作');
    expect(PRELOAD).toContain("ipcRenderer.invoke('browser:guestEdit', tabId, op)");
    expect(PANEL).toContain("api?.guestEdit === 'function'");
  });

  it('★★★ 菜单复用全局 .ctx-menu 基座 + 渲染后定位（不自造样式、不猜宽高）', () => {
    expect(PANEL).toContain('class="ctx-menu browser-page-ctx"');
    expect(PANEL, '★ 页内右键没用 placeMenuAfterRender').toMatch(/onGuestContextMenu[\s\S]{0,1600}placeMenuAfterRender\(pageCtxEl/);
    expect(PANEL).toContain('placeMenuAfterRender(tabCtxEl');
    expect(PANEL, '★ 旧的"猜死 172×206"定位又回来了').not.toContain('const W = 172, H = 206');
  });

  it('★★ 右键菜单同时覆盖普通浏览器动作与 AI 动作', () => {
    for (const k of ['在新标签页中打开链接', '复制链接地址', '剪切', '粘贴', '全选', '重新加载', '用系统浏览器打开']) {
      expect(PANEL, `★ 右键缺普通动作 ${k}`).toContain(k);
    }
    for (const k of ['问 AI：这段讲的是什么', 'AI 总结选中内容', 'AI 翻译选中内容', '批注这一块']) {
      expect(PANEL, `★ 右键缺 AI 动作 ${k}`).toContain(k);
    }
  });

  it('★★★ 划词浮条：坐标来自 guest 选区矩形 + webview 偏移，且 agent 接管期间不弹', () => {
    expect(PANEL).toContain('const READ_SELECTION_RECT');
    expect(PANEL).toContain('range.getBoundingClientRect()');
    expect(PANEL).toContain('getClientRects()');            // 不可见选区（display:none 等）要过滤
    expect(PANEL).toContain('class="browser-viewport" ref="viewportRef" @mouseup="onViewportMouseUp"');
    const at = PANEL.indexOf('async function onViewportMouseUp(');
    const body = PANEL.slice(at, at + 700);
    expect(body, '★ agent 接管时弹浮条会抢焦点').toContain('if (inputLocked.value) return;');
    expect(body).toContain('isRealPageUrl(tab.url)');       // 起始页/about:blank 不弹
  });

  it('★★ 浮条/菜单必须实心且不残留（查找条踩过 --el-bg-color 带 alpha 的坑）', () => {
    const at = PANEL.indexOf('.sel-bar {');
    expect(at).toBeGreaterThanOrEqual(0);
    const css = PANEL.slice(at, at + 400);
    expect(css).toContain('background: var(--el-bg-color-overlay, #fff)');
    expect(css).toContain('flex-wrap: nowrap');
    expect(PANEL).toContain('function dismissBrowserPopups()');
    expect(PANEL).toMatch(/if \(e\.key === 'Escape' && \(pageCtx\.value\.visible \|\| selBar\.value\.visible/);
  });

  it('★ 选区交给 AI 时自动展开侧栏（不让用户复制粘贴）', () => {
    const at = PANEL.indexOf('function askAboutSelection(');
    const body = PANEL.slice(at, at + 700);
    expect(body).toContain('setPageChatOpen(true)');
    expect(body).toContain('pageChat.send(');
    expect(body).toContain('hideSelBar()');
  });
});

describe('⑤ setup 期 TDZ 防线（2026-12-20 真机 CDP 实测：面板曾白屏）', () => {



  it('★★★ 任何 watch(activeTabId) 必须排在 storeToRefs 解构之后', () => {
    const storeIdx = PANEL.indexOf('} = storeToRefs(browserStore as any)');
    expect(storeIdx, '未找到 storeToRefs 解构').toBeGreaterThanOrEqual(0);
    let i = -1;
    let n = 0;
    while ((i = PANEL.indexOf('watch(activeTabId', i + 1)) >= 0) {
      const lineStart = PANEL.lastIndexOf('\n', i) + 1;
      if (PANEL.slice(lineStart, lineStart + 8).trimStart().startsWith('//')) continue;  // 注释行不算
      n++;
      expect(i, '★ watch(activeTabId) 早于 storeToRefs ⇒ setup 里 ReferenceError(TDZ) ⇒ 浏览器面板挂载失败、页面空白').toBeGreaterThan(storeIdx);
    }
    expect(n, '未找到任何 watch(activeTabId)').toBeGreaterThan(0);
  });

  it('★★★ 可见性闸门必须看 shell，不能看 viewport（起始页 v-show=false 会让快捷键全失效）', () => {
    const at = PANEL.indexOf('function browserPanelVisible(');
    expect(at).toBeGreaterThanOrEqual(0);
    const body = PANEL.slice(at, at + 500);
    expect(body, "★ 闸门若用 viewportRef 自身的 offsetParent，空标签页/起始页时 v-show=false ⇒ 快捷键全死").toContain("closest('.browser-shell')");
  });

  it('★★ 菜单排版规则必须写在非 scoped 样式块（popper 被 teleport 到 body，无 data-v-*）', () => {
    expect(PANEL, '★ ⋮ 菜单没挂 popper-class，无法命名空间隔离').toContain('popper-class="browser-more-popper"');
    const globalBlock = PANEL.slice(PANEL.lastIndexOf('<style>'));
    expect(globalBlock, '★ 找不到非 scoped 样式块').toContain('.browser-more-popper .el-dropdown-menu');
    expect(globalBlock).toContain('max-height');          // 条目变多后不得把最后一项挤出视口
    expect(globalBlock).toContain('margin-left: auto');   // 键帽右靠且不与长文案重叠
  });

  it('★ BROWSER_COMMANDS 建表同样不得早于 storeToRefs', () => {
    const storeIdx = PANEL.indexOf('} = storeToRefs(browserStore as any)');
    expect(PANEL.indexOf('const BROWSER_COMMANDS'), '★ 快捷键命令表在 ref 就绪前建立').toBeGreaterThan(storeIdx);
  });

  it('★ 块位置约束有注释说明（防后来者好心"整理"回上面）', () => {
    expect(PANEL).toContain('位置约束（勿上移）');
  });
});
