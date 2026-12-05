// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp, nextTick, type App } from 'vue';
import { createMemoryHistory, createRouter } from 'vue-router';
import WorkspaceModeSwitch from './WorkspaceModeSwitch.vue';
import { activeMode, leadOf, setLead } from '../../stores/mode';

let app: App | null = null;
let host: HTMLElement | null = null;

afterEach(() => {
  app?.unmount();
  host?.remove();
  app = null;
  host = null;
  document.body.innerHTML = '';
});

describe('WorkspaceModeSwitch', () => {
  it('离开工作台后收起，返回工作台时恢复', async () => {
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: '/browser', component: { template: '<div />' } },
        { path: '/design-studio', component: { template: '<div />' } },
      ],
    });
    await router.push('/browser');
    await router.isReady();
    activeMode.value = 'design-studio';
    setLead('design-studio', 'human');

    host = document.createElement('div');
    document.body.appendChild(host);
    app = createApp(WorkspaceModeSwitch);
    app.use(router);
    app.mount(host);
    await nextTick();

    expect(host.querySelector('.workspace-lead-switch')).toBeNull();

    await router.push('/design-studio');
    await nextTick();

    expect(host.querySelector('.workspace-lead-switch')).not.toBeNull();
  });

  it('插件模式按路由识别，切换 AI/人工时不跳回办公页', async () => {
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: '/game-studio', component: { template: '<div />' } },
        { path: '/office', component: { template: '<div />' } },
        { path: '/chat', component: { template: '<div />' } },
      ],
    });
    await router.push('/game-studio');
    await router.isReady();
    activeMode.value = 'office';
    setLead('game-studio', 'human');

    host = document.createElement('div');
    document.body.appendChild(host);
    app = createApp(WorkspaceModeSwitch);
    app.use(router);
    app.mount(host);
    await nextTick();

    const buttons = Array.from(host.querySelectorAll<HTMLButtonElement>('.workspace-lead-option'));
    expect(buttons.map((button) => button.textContent?.trim())).toEqual(['AI 协作', '制作']);

    buttons[0].click();
    await nextTick();
    expect(leadOf('game-studio')).toBe('ai');
    expect(activeMode.value).toBe('game-studio');
    expect(router.currentRoute.value.path).toBe('/game-studio');

    buttons[1].click();
    await nextTick();
    expect(leadOf('game-studio')).toBe('human');
    expect(router.currentRoute.value.path).toBe('/game-studio');
  });

  it('switches the novel lead in place without navigating away', async () => {
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: '/novel', component: { template: '<div />' } },
        { path: '/chat', component: { template: '<div />' } },
      ],
    });
    const pushSpy = vi.spyOn(router, 'push');
    await router.push('/novel');
    await router.isReady();
    pushSpy.mockClear();
    activeMode.value = 'office';
    setLead('novel', 'human');

    host = document.createElement('div');
    document.body.appendChild(host);
    app = createApp(WorkspaceModeSwitch);
    app.use(router);
    app.mount(host);
    await nextTick();

    const buttons = Array.from(host.querySelectorAll<HTMLButtonElement>('.workspace-lead-option'));
    expect(buttons.map((button) => button.textContent?.trim())).toEqual(['AI 协作', '写作台']);

    buttons[0].click();
    await nextTick();
    await router.isReady();
    await nextTick();
    expect(leadOf('novel')).toBe('ai');
    expect(activeMode.value).toBe('novel');
    // 只换排布，不导航：推路由会把写作台页面推走（实测切不了主导方）。
    expect(pushSpy).not.toHaveBeenCalled();
    expect(router.currentRoute.value.path).toBe('/novel');

    buttons[1].click();
    await nextTick();
    await router.isReady();
    await nextTick();
    expect(leadOf('novel')).toBe('human');
    expect(pushSpy).not.toHaveBeenCalled();
  });

  it('supports career mode without leaving the workbench', async () => {
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [{ path: '/career', component: { template: '<div />' } }],
    });
    await router.push('/career');
    await router.isReady();
    activeMode.value = 'office';
    setLead('career', 'human');

    host = document.createElement('div');
    document.body.appendChild(host);
    app = createApp(WorkspaceModeSwitch);
    app.use(router);
    app.mount(host);
    await nextTick();

    const buttons = Array.from(host.querySelectorAll<HTMLButtonElement>('.workspace-lead-option'));
    expect(buttons.map((button) => button.textContent?.trim())).toEqual(['AI 协作', '求职台']);

    buttons[0].click();
    await nextTick();
    expect(leadOf('career')).toBe('ai');
    expect(activeMode.value).toBe('career');
    expect(router.currentRoute.value.path).toBe('/career');
  });
});
