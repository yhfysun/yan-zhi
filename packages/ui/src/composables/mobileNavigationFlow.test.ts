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
const FORM_STACK = read('components/workbench/FormStackSwitch.vue');
const MODE_STORE = read('stores/mode.ts');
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
    expect(MODE_SWITCH).toContain('resolveModeIcon');
    expect(MODE_SWITCH).toContain('groupModeDefs');
    expect(MODE_SWITCH).toMatch(
      /\.mode-sheet-mask\s*\{[^}]*padding-bottom:\s*calc\(56px \+ env\(safe-area-inset-bottom/,
    );
    expect(MODE_SWITCH).toMatch(
      /\.mode-sheet\s*\{[^}]*max-height:\s*min\(78dvh, calc\(100dvh - 72px - env\(safe-area-inset-bottom/,
    );
  });

  it('移动端顶栏与模式切换收口：只保留指挥台入口，顶栏不再放 MobileModeSwitch / WorkspaceModeSwitch', () => {
    const marker = APP.indexOf('class="mobile-topbar"');
    const start = APP.lastIndexOf('<header', marker);
    const mobileTopbar = APP.slice(
      start,
      APP.indexOf('</header>', start),
    );
    expect(mobileTopbar).not.toContain('<MobileModeSwitch');
    expect(mobileTopbar).not.toContain('<WorkspaceModeSwitch');
    expect(mobileTopbar).toContain('mobile-cockpit-entry');
    expect(CHAT_TOPBAR).toContain('mobile-chat-cockpit');
    expect(CHAT_TOPBAR).not.toContain('<MobileModeSwitch');
    expect(CHAT_TOPBAR).not.toContain('<WorkspaceModeSwitch');
    expect(WORKSPACE_SWITCH).toContain('<FormStackSwitch');
    expect(WORKSPACE_SWITCH).not.toContain('AI 协作');
    expect(WORKSPACE_SWITCH).not.toContain('人工工作台');
    expect(FORM_STACK).toContain('data-form="work"');
    expect(FORM_STACK).toContain('data-form="review"');
    expect(FORM_STACK).toContain('工作');
    expect(FORM_STACK).toContain('审查');
    expect(FORM_STACK).toContain('role="switch"');
    expect(FORM_STACK).not.toContain('<span>工作</span>');
    expect(FORM_STACK).not.toContain('<span>审查</span>');
    expect(FORM_STACK).toContain('hintStorageKey');
    expect(WORKSPACE_SWITCH).toContain('hint-storage-key="yz:form-switch:coach:v1"');
    expect(WORKSPACE_SWITCH).toContain('aria-live="polite"');
    expect(WORKSPACE_SWITCH).toContain('hasDualForms(currentMode.value)');
    const dualStart = MODE_STORE.indexOf('export const DUAL_FORM_MODES');
    const dualEnd = MODE_STORE.indexOf(']);', dualStart);
    expect(dualStart).toBeGreaterThan(-1);
    expect(MODE_STORE.slice(dualStart, dualEnd)).not.toContain("'learning'");
    expect(MODE_STORE.slice(dualStart, dualEnd)).not.toContain("'live'");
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
    expect(MODE_SWITCH).toContain('onPick(option.def.key)');
  });

  it('效率与资讯/舆情是独立完整页面，工具页只留标题，不再重复显示工作模式切换', () => {
    expect(APP).toContain("route.name === 'efficiency'");
    expect(APP).toContain("route.name === 'news'");
    expect(APP).toContain("route.name === 'sentiment'");
    expect(APP).toContain("route.path.startsWith('/learning')");
    expect(APP).not.toContain('<MobileModeSwitch');
    expect(APP).not.toContain('<WorkspaceModeSwitch');
    expect(APP).toContain('mobile-cockpit-entry');
    expect(APP).toContain("'/mail'");
    expect(APP).toContain("'/knowledge'");
    expect(APP).toContain("notes: '笔记'");
    expect(APP).toContain("news: '资讯'");
  });
});
