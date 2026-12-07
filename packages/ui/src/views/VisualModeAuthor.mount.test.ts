// @vitest-environment jsdom
import { createApp, nextTick, type App } from 'vue';
import { createMemoryHistory, createRouter, type Router } from 'vue-router';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import VisualModeAuthor from './VisualModeAuthor.vue';
import {
  CUSTOM_VISUAL_MODES_KEY,
  customVisualModes,
} from '../components/learning/visual/custom-visual-modes';

describe('VisualModeAuthor', () => {
  let app: App | null = null;
  let host: HTMLElement;
  let router: Router;

  beforeEach(async () => {
    localStorage.clear();
    customVisualModes.value = [];
    host = document.createElement('div');
    document.body.appendChild(host);
    router = createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: '/visual-mode-author', component: VisualModeAuthor },
        { path: '/visual-learning', component: { template: '<div />' } },
        { path: '/custom-visual/:modeKey', component: { template: '<div />' } },
      ],
    });
    await router.push('/visual-mode-author');
    await router.isReady();
    app = createApp(VisualModeAuthor);
    app.use(router);
    app.mount(host);
    await nextTick();
  });

  afterEach(() => {
    app?.unmount();
    app = null;
    host.remove();
  });

  it('creates a named top-level mode with its selected scene composition', async () => {
    const name = host.querySelector<HTMLInputElement>('input[aria-label="自定义模式名称"]');
    if (!name) throw new Error('Missing mode name input');
    name.value = '物理实验';
    name.dispatchEvent(new Event('input', { bubbles: true }));
    await nextTick();

    const save = [...host.querySelectorAll<HTMLButtonElement>('button')]
      .find((button) => button.textContent?.includes('保存模式'));
    if (!save) throw new Error('Missing save button');
    save.click();
    await nextTick();

    expect(customVisualModes.value).toHaveLength(1);
    expect(customVisualModes.value[0].name).toBe('物理实验');
    expect(customVisualModes.value[0].sceneIds).toEqual(['quadratic', 'kinematics']);
    expect(host.textContent).toContain('顶层模式切换器已同步');
    expect(JSON.parse(localStorage.getItem(CUSTOM_VISUAL_MODES_KEY) || '[]')).toHaveLength(1);
  });

  it('supports deleting the selected custom mode', async () => {
    const name = host.querySelector<HTMLInputElement>('input[aria-label="自定义模式名称"]');
    if (!name) throw new Error('Missing mode name input');
    name.value = '待删除模式';
    name.dispatchEvent(new Event('input', { bubbles: true }));
    const save = [...host.querySelectorAll<HTMLButtonElement>('button')]
      .find((button) => button.textContent?.includes('保存模式'));
    save?.click();
    await nextTick();

    const remove = host.querySelector<HTMLButtonElement>('.visual-author-delete');
    if (!remove) throw new Error('Missing delete button');
    expect(remove.disabled).toBe(false);
    if (!customVisualModes.value.some((mode) => mode.id === remove.dataset.selectedMode)) {
      throw new Error(`Delete button does not reference the saved mode: ${remove.outerHTML}`);
    }
    remove.click();
    await nextTick();
    expect(remove.dataset.deleteArmed).toBe('true');
    const confirmRemove = host.querySelector<HTMLButtonElement>('.visual-author-delete');
    if (!confirmRemove) throw new Error('Missing delete confirmation button');
    expect(confirmRemove.disabled).toBe(false);
    confirmRemove.click();
    await nextTick();
    expect(customVisualModes.value).toHaveLength(0);
  });
});
