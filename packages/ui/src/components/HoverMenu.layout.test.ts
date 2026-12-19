// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp, defineComponent, h, nextTick, type App } from 'vue';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import HoverMenu from './HoverMenu.vue';
import type { HoverMenuItem } from './HoverMenu.vue';

const SRC = readFileSync(resolve(__dirname, 'HoverMenu.vue'), 'utf8');
const MENU_CSS = readFileSync(resolve(__dirname, '../styles/menu.css'), 'utf8');

const IconStub = defineComponent({
  name: 'ElIcon',
  setup(_, { slots }) {
    return () => h('span', { class: 'el-icon' }, slots.default?.());
  },
});

const ITEMS: HoverMenuItem[] = [
  {
    key: 'group-a',
    label: '平台管理',
    children: Array.from({ length: 9 }, (_, i) => ({
      key: `child-${i}`,
      label: `菜单项 ${i + 1}`,
      desc: '用于验证二级菜单的最大高度与视口避让',
    })),
  },
];

let app: App | null = null;
let host: HTMLElement | null = null;

afterEach(() => {
  app?.unmount();
  app = null;
  host?.remove();
  host = null;
  vi.restoreAllMocks();
});

function rect(left: number, top: number, right: number, bottom: number): DOMRect {
  return {
    left,
    top,
    right,
    bottom,
    width: right - left,
    height: bottom - top,
    x: left,
    y: top,
    toJSON: () => ({}),
  } as DOMRect;
}

function mountMenu(wrapRect: DOMRect, anchorRect: DOMRect) {
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    if (this.classList.contains('hm-wrap')) return wrapRect;
    if (this.classList.contains('hm-item')) return anchorRect;
    return rect(0, 0, 0, 0);
  });
  vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(function (this: HTMLElement) {
    return this.classList.contains('hm-sub') ? 520 : 0;
  });
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) {
    return this.classList.contains('hm-sub') ? 420 : 0;
  });
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(function (this: HTMLElement) {
    return this.classList.contains('hm-sub') ? 240 : 0;
  });
  vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(1280);
  vi.spyOn(window, 'innerHeight', 'get').mockReturnValue(688);

  host = document.createElement('div');
  document.body.appendChild(host);
  app = createApp(HoverMenu, { items: ITEMS, width: 196 });
  app.component('el-icon', IconStub);
  app.mount(host);
}

describe('HoverMenu · 长菜单与二级面板布局', () => {
  it('主列表与二级列表都独立限高滚动，避免菜单顶出窗口', () => {
    expect(SRC).toMatch(/\.hm-list\s*\{[\s\S]*?max-height:\s*min\(520px,\s*70vh\);/);
    expect(SRC).toMatch(/\.hm-list\s*\{[\s\S]*?overflow-y:\s*auto;/);
    expect(SRC).toMatch(/\.hm-list\s*\{[\s\S]*?scrollbar-width:\s*none;/);
    expect(SRC).toMatch(/\.hm-sub-list\s*\{[\s\S]*?overflow-y:\s*auto;/);
    expect(SRC).toMatch(/\.hm-sub\s*\{[\s\S]*?max-height:\s*min\(320px,\s*calc\(100vh - 16px\)\);/);
    expect(SRC).toMatch(/\.hm-sub-list\s*\{[\s\S]*?scrollbar-width:\s*none;/);
    expect(SRC).toMatch(/\.hm-list::-webkit-scrollbar,[\s\S]*?\.hm-sub-list::-webkit-scrollbar/);
    expect(SRC).toMatch(/\.hm-list::-webkit-scrollbar,[\s\S]*?\.hm-sub-list::-webkit-scrollbar\s*\{[\s\S]*?display:\s*none;/);
    expect(MENU_CSS).toMatch(/\.el-dropdown-menu\s*\{[\s\S]*?max-height:\s*min\(520px,\s*70vh\);/);
    expect(MENU_CSS).toMatch(/\.el-dropdown-menu\s*\{[\s\S]*?overflow-y:\s*auto;/);
    expect(MENU_CSS).toMatch(/\.el-dropdown-menu\s*\{[\s\S]*?scrollbar-width:\s*none;/);
  });

  it('靠近底部时把二级面板向上收进视口，并固定为可滚动高度', async () => {
    mountMenu(rect(100, 60, 300, 100), rect(110, 640, 280, 680));

    const anchor = host!.querySelector('.hm-item') as HTMLElement;
    anchor.dispatchEvent(new MouseEvent('mouseenter'));
    await nextTick();
    await nextTick();

    const panel = host!.querySelector('.hm-sub') as HTMLElement;
    expect(panel).toBeTruthy();
    expect(panel.style.top).toBe('300px');
    expect(panel.style.maxHeight).toBe('320px');
    expect(panel.classList.contains('is-left')).toBe(false);
  });

  it('右侧空间不足时自动翻到主菜单左侧', async () => {
    mountMenu(rect(1000, 60, 1200, 100), rect(1010, 180, 1180, 220));

    const anchor = host!.querySelector('.hm-item') as HTMLElement;
    anchor.dispatchEvent(new MouseEvent('mouseenter'));
    await nextTick();
    await nextTick();

    const panel = host!.querySelector('.hm-sub') as HTMLElement;
    expect(panel).toBeTruthy();
    expect(panel.classList.contains('is-left')).toBe(true);
  });
});
