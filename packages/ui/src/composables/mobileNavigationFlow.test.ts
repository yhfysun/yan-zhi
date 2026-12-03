import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const ROOT = resolve(__dirname, '..');
const read = (path: string) => readFileSync(resolve(ROOT, path), 'utf8');

const APP = read('App.vue');
const CHAT_TOPBAR = read('components/chat/ChatTopbar.vue');
const MODE_SWITCH = read('components/MobileModeSwitch.vue');
const LEAD_TOGGLE = read('components/workbench/LeadToggle.vue');
const WORKSPACE_SWITCH = read('components/workbench/WorkspaceModeSwitch.vue');
const LEARNING = read('views/LearningV2.vue');
const MOBILE_NAV_DRAWER = read('components/MobileNavDrawer.vue');

describe('移动端统一导航与返回路径', () => {
  it('聊天页“更多”与非聊天页共用右侧抽屉', () => {
    const mobileTopbar = CHAT_TOPBAR.slice(
      CHAT_TOPBAR.indexOf('<div v-if="isMobile"'),
      CHAT_TOPBAR.indexOf('<div v-else class="chat-topbar"'),
    );
    expect(mobileTopbar).toContain('aria-label="更多"');
    expect(mobileTopbar).toContain('@click="openMobileNavDrawer"');
    expect(mobileTopbar).not.toContain('<el-dropdown');
    expect(APP).toContain('mobileNavDrawerOpen');
    // 2026-11-21 顶栏「更多」按钮已按用户要求移除（TabBar「我的」直达设置），
    // 抽屉仍由 App 挂载、聊天页 ChatTopbar 保留入口 —— 断言组件挂载与联动状态仍在。
    expect(APP).toContain('<MobileNavDrawer');
    expect(APP).toContain('mobileNavDrawerOpen');
  });

  it('模式选择抽屉停在 TabBar 上方，最后一个模式也完整可点', () => {
    expect(MODE_SWITCH).not.toContain('mode-pill-caret');
    expect(MODE_SWITCH).not.toContain('<ArrowDown');
    expect(MODE_SWITCH).toContain('EditPen');
    expect(MODE_SWITCH).toMatch(
      /\.mode-sheet-mask\s*\{[^}]*padding-bottom:\s*calc\(56px \+ env\(safe-area-inset-bottom/,
    );
    expect(MODE_SWITCH).toMatch(
      /\.mode-sheet\s*\{[^}]*max-height:\s*min\(78dvh, calc\(100dvh - 72px - env\(safe-area-inset-bottom/,
    );
  });

  it('移动工作台把 AI/人工切换收口到顶部，不再使用右下角悬浮按钮', () => {
    const start = APP.indexOf('<header v-else-if="mobileShellAsRoot');
    const mobileTopbar = APP.slice(
      start,
      APP.indexOf('</header>', start),
    );
    expect(mobileTopbar).toContain('<WorkspaceModeSwitch v-if="!hidesMobileWorkspaceControls" />');
    expect(CHAT_TOPBAR).toContain('<WorkspaceModeSwitch');
    expect(WORKSPACE_SWITCH).toMatch(
      /@media \(max-width: 900px\), \(hover: none\)[\s\S]*?min-width:\s*76px/,
    );
    expect(WORKSPACE_SWITCH).toContain('<span>AI 协作</span>');
    expect(WORKSPACE_SWITCH).toContain('<span>{{ humanLabel }}</span>');
    expect(WORKSPACE_SWITCH).toContain('aria-label="AI 协作"');
    expect(WORKSPACE_SWITCH).toContain('aria-label="人工工作台"');
    expect(LEAD_TOGGLE).toMatch(/\.lead-toggle-wrap\s*\{[^}]*display:\s*none/);
    expect(LEAD_TOGGLE).not.toContain('display: block');
  });

  it('从阅读器返回时保留图书馆，而不是掉回学科总览', () => {
    const start = LEARNING.indexOf('function openReadingBook');
    const end = LEARNING.indexOf('function closeReadingBook', start);
    const openReader = LEARNING.slice(start, end);
    expect(openReader).toContain('readerOpen.value = true');
    expect(openReader).not.toContain('libraryOpen.value = false');
  });

  it('店铺只通过顶部模式切换进入，不在「更多」里生成重复入口', () => {
    expect(MOBILE_NAV_DRAWER).not.toContain("label: '店铺运营'");
    expect(MOBILE_NAV_DRAWER).not.toContain("setMode('shop')");
    expect(MOBILE_NAV_DRAWER).not.toContain('modeRoute(\'shop\')');
    expect(MODE_SWITCH).toContain('visibleModeDefs');
    expect(MODE_SWITCH).toContain('onPick(d.key)');
  });

  it('笔记与资讯是独立底部入口，移动顶栏不再重复显示办公模式切换', () => {
    expect(APP).toContain("route.name === 'notes' || route.name === 'news' || route.path.startsWith('/learning')");
    expect(APP).toContain('<MobileModeSwitch v-if="!hidesMobileWorkspaceControls" />');
    expect(APP).toContain('<WorkspaceModeSwitch v-if="!hidesMobileWorkspaceControls" />');
    expect(APP).toContain("notes: '笔记'");
    expect(APP).toContain("news: '资讯'");
  });
});
