// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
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
});
