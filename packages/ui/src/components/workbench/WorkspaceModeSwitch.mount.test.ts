// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp, nextTick, type App } from 'vue';
import { createMemoryHistory, createRouter } from 'vue-router';
import WorkspaceModeSwitch from './WorkspaceModeSwitch.vue';
import { activeMode, formOf, leadOf, setForm, setLead } from '../../stores/mode';

let app: App | null = null;
let host: HTMLElement | null = null;

afterEach(() => {
  app?.unmount();
  host?.remove();
  app = null;
  host = null;
  localStorage.clear();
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

  it('插件模式按路由识别，层叠图标切换工作/审查时不跳回办公页', async () => {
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

    const stack = host.querySelector<HTMLButtonElement>('.form-stack');
    expect(stack).not.toBeNull();
    expect(stack!.textContent?.trim()).toBe('');
    expect(stack!.querySelector('[data-form="work"]')).not.toBeNull();
    expect(stack!.querySelector('[data-form="review"]')).not.toBeNull();
    expect(stack!.dataset.currentForm).toBe('review');

    stack!.dispatchEvent(new MouseEvent('mouseenter'));
    await nextTick();
    expect(
      document.body.querySelector('.form-stack__tip')?.textContent?.replace(/\s+/g, ''),
    ).toBe('工作/审查');
    stack!.dispatchEvent(new MouseEvent('mouseleave'));

    stack!.click();
    await nextTick();
    expect(leadOf('game-studio')).toBe('ai');
    expect(activeMode.value).toBe('game-studio');
    expect(router.currentRoute.value.path).toBe('/game-studio');
    expect(stack!.dataset.currentForm).toBe('work');
    expect(host.querySelector('[aria-live="polite"]')?.textContent).toContain('已切换到工作形态');

    stack!.click();
    await nextTick();
    expect(leadOf('game-studio')).toBe('human');
    expect(router.currentRoute.value.path).toBe('/game-studio');

    // ↑ / ↓ 对应上一个 / 下一个形态
    stack!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));
    await nextTick();
    expect(leadOf('game-studio')).toBe('ai');
    stack!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    await nextTick();
    expect(leadOf('game-studio')).toBe('human');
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

    const stack = host.querySelector<HTMLButtonElement>('.form-stack');
    expect(stack).not.toBeNull();

    stack!.click();
    await nextTick();
    await router.isReady();
    await nextTick();
    expect(leadOf('novel')).toBe('ai');
    expect(activeMode.value).toBe('novel');
    // 只换排布，不导航：推路由会把写作台页面推走（实测切不了主导方）。
    expect(pushSpy).not.toHaveBeenCalled();
    expect(router.currentRoute.value.path).toBe('/novel');

    stack!.click();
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

    const stack = host.querySelector<HTMLButtonElement>('.form-stack');
    expect(stack).not.toBeNull();

    stack!.click();
    await nextTick();
    expect(leadOf('career')).toBe('ai');
    expect(activeMode.value).toBe('career');
    expect(router.currentRoute.value.path).toBe('/career');
  });

  it('直接进入 /office 时按办公形态显示，切回工作会同步回办公模式', async () => {
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: '/office', component: { template: '<div />' } },
        { path: '/chat', component: { template: '<div />' } },
      ],
    });
    await router.push('/office');
    await router.isReady();
    activeMode.value = 'dev';
    setLead('dev', 'human');
    setForm('office', 'review');

    host = document.createElement('div');
    document.body.appendChild(host);
    app = createApp(WorkspaceModeSwitch);
    app.use(router);
    app.mount(host);
    await nextTick();

    const stack = host.querySelector<HTMLButtonElement>('.form-stack');
    expect(stack).not.toBeNull();
    expect(stack!.dataset.currentForm).toBe('review');

    stack!.click();
    await nextTick();
    await router.isReady();
    await nextTick();

    expect(activeMode.value).toBe('office');
    expect(formOf('office')).toBe('work');
    await vi.waitFor(() => expect(router.currentRoute.value.path).toBe('/chat'));
  });

  it('首次进入自动提示工作/审查一次，随后仅 hover / focus 显示', async () => {
    vi.useFakeTimers();
    try {
      const router = createRouter({
        history: createMemoryHistory(),
        routes: [{ path: '/code', component: { template: '<div />' } }],
      });
      await router.push('/code');
      await router.isReady();
      activeMode.value = 'dev';
      setLead('dev', 'human');

      host = document.createElement('div');
      document.body.appendChild(host);
      app = createApp(WorkspaceModeSwitch);
      app.use(router);
      app.mount(host);
      await nextTick();

      expect(document.body.querySelector('.form-stack__tip')).toBeNull();
      vi.advanceTimersByTime(500);
      await nextTick();
      expect(
        document.body.querySelector('.form-stack__tip')?.textContent?.replace(/\s+/g, ''),
      ).toBe('工作/审查');

      vi.advanceTimersByTime(3300);
      await nextTick();
      expect(document.body.querySelector('.form-stack__tip')).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});
