// @vitest-environment jsdom
// AppRail 挂载测试（批次 2 壳层，2027-01-02）
//   ① 渲染：logo + 3 个一级入口 + 4 个场景包锚点 + 设置
//   ② hover 场景包 → 面板展开且含该包全部模式（hover-to-expand 交互偏好）
//   ③ 点击模式 → mode-click 事件携带真相源路由
//   ④ activeMode 反查高亮对应场景包
import { createApp, nextTick, type App } from 'vue';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import AppRail from './AppRail.vue';
import { SCENE_PACKS } from '../../utils/scene-packs';

describe('AppRail', () => {
  let app: App | null = null;
  let host: HTMLElement;

  beforeEach(() => {
    localStorage.clear();
    host = document.createElement('div');
    document.body.appendChild(host);
  });

  afterEach(() => {
    app?.unmount();
    app = null;
    host.remove();
    document.querySelectorAll('.yz-pack-panel').forEach((el) => el.remove());
  });

  function mount(props: Record<string, unknown> = {}) {
    app = createApp({
      render: () => require('vue').h(AppRail, props),
    });
    // Teleport 目标必须存在
    app.mount(host);
  }

  it('渲染 1 个 3D 办公入口 + 5 个场景包锚点 + 设置', async () => {
    mount({ activeRoute: '/home' });
    await nextTick();
    const rail = host.querySelector('[data-yz-id="app-rail"]');
    expect(rail).toBeTruthy();
    expect(host.querySelector('.rail-logo')).toBeFalsy();
    const items = host.querySelectorAll('.rail-item');
    // 1 一级（3D 办公）+ 5 场景包 + 1 设置
    expect(items.length).toBe(1 + SCENE_PACKS.length + 1);
    expect(host.querySelectorAll('.rail-pack-anchor').length).toBe(SCENE_PACKS.length);
    const labels = [...items].map((b) => b.getAttribute('aria-label'));
    expect(labels.includes('3D 办公')).toBe(true);
    expect(labels.includes('星系办公')).toBe(false);
    expect(labels.includes('首页')).toBe(false);
    expect(labels.includes('资料库')).toBe(false);
    expect(labels.includes('任务 · 聊天')).toBe(false);
  });

  it('hover 场景包锚点 → 面板展开且含该包全部模式，点击发出 mode-click', async () => {
    const events: Array<{ modeKey: string; route: string }> = [];
    const { h } = await import('vue');
    app = createApp({
      render: () => h(AppRail, {
        activeRoute: '/home',
        onModeClick: (modeKey: string, route: string) => events.push({ modeKey, route }),
      }),
    });
    app.mount(host);
    await nextTick();
    const anchors = host.querySelectorAll('.rail-pack-anchor');
    expect(anchors.length).toBe(SCENE_PACKS.length);
    const firstPack = SCENE_PACKS[1];
    anchors[1].dispatchEvent(new MouseEvent('mouseenter', { bubbles: true }));
    await nextTick();
    const panel = document.querySelector('[data-yz-id="scene-pack-panel"]');
    expect(panel, 'hover 后场景包面板必须出现').toBeTruthy();
    const modeButtons = panel!.querySelectorAll('.pack-item');
    expect(modeButtons.length).toBe(firstPack.modes.length);
    (modeButtons[0] as HTMLElement).click();
    await nextTick();
    expect(events.length).toBe(1);
    expect(events[0].modeKey).toBe(firstPack.modes[0].key);
    expect(events[0].route).toBe(firstPack.modes[0].route);
  });

  it('高亮只认当前路由所属场景包（离开模式页不残留高亮）', async () => {
    const { h } = await import('vue');
    app = createApp({ render: () => h(AppRail, { activeRoute: '/library', activeMode: 'office' }) });
    app.mount(host);
    await nextTick();
    expect(host.querySelectorAll('.rail-on-bar').length).toBe(0);
    app.unmount();
    app = createApp({ render: () => h(AppRail, { activeRoute: '/tower' }) });
    app.mount(host);
    await nextTick();
    expect(host.querySelector('[aria-label="3D 办公"]')?.classList.contains('on')).toBe(true);
    app.unmount();
    app = createApp({ render: () => h(AppRail, { activeRoute: '/nebula' }) });
    app.mount(host);
    await nextTick();
    expect(host.querySelector('[aria-label="3D 办公"]')?.classList.contains('on')).toBe(true);
    expect(host.querySelectorAll('.rail-on-bar').length).toBe(0);
  });


  it('自定义布局：隐藏项不渲染、顺序跟随用户排序', async () => {
    const { h } = await import('vue');
    const { _resetNavLayoutState, toggleNavItem, moveNavItem } = await import('../../utils/nav-layout');
    localStorage.clear();
    _resetNavLayoutState();
    toggleNavItem('dev', false);
    moveNavItem('learning', -1);
    app = createApp({ render: () => h(AppRail, { activeRoute: '/chat' }) });
    app.mount(host);
    await nextTick();
    const labels = [...host.querySelectorAll('.rail-item')].map((b) => b.getAttribute('aria-label'));
    expect(labels).not.toContain('开发场景包');
    // 学习场景包上移一位后应排在地产场景包之前（电商 < 学习）
    expect(labels.indexOf('学习场景包')).toBeLessThan(labels.indexOf('电商场景包'));
    toggleNavItem('dev', true);
  });

  it('设置按钮发出 navigate("/settings")', async () => {
    const { h } = await import('vue');
    const nav: string[] = [];
    app = createApp({
      render: () => h(AppRail, { activeRoute: '', onNavigate: (r: string) => nav.push(r) }),
    });
    app.mount(host);
    await nextTick();
    const buttons = [...host.querySelectorAll('.rail-item')] as HTMLElement[];
    const settings = buttons.find((b) => b.getAttribute('aria-label') === '设置')!;
    expect(settings).toBeTruthy();
    settings.click();
    await nextTick();
    expect(nav).toEqual(['/settings']);
  });
});
