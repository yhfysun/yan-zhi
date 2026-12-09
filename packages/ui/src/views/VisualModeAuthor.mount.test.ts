// @vitest-environment jsdom
import { createApp, nextTick, type App } from 'vue';
import { createMemoryHistory, createRouter, type Router } from 'vue-router';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import VisualModeAuthor from './VisualModeAuthor.vue';
import {
  buildCustomVisualModePackage,
  parseCustomVisualModePackage,
} from '@yan-zhi/shared';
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

  it('keeps the authored activity order through save, reload and package round trip', async () => {
    const down = host.querySelector<HTMLButtonElement>('[data-activity-down="scene.quadratic"]');
    if (!down) throw new Error('Missing move-down control');
    down.click();
    await nextTick();

    const addOptics = [...host.querySelectorAll<HTMLInputElement>('.visual-author-scenes input')]
      .find((input) => input.closest('label')?.textContent?.includes('透镜'));
    if (!addOptics) throw new Error('Missing optics scene checkbox');
    addOptics.checked = true;
    addOptics.dispatchEvent(new Event('change', { bubbles: true }));
    await nextTick();

    const save = [...host.querySelectorAll<HTMLButtonElement>('button')]
      .find((button) => button.textContent?.includes('保存模式'));
    save?.click();
    await nextTick();

    const saved = customVisualModes.value[0];
    expect(saved.activities.map((activity) => activity.activityId))
      .toEqual(['scene.kinematics', 'scene.quadratic', 'scene.optics']);
    expect(saved.sceneIds).toEqual(['kinematics', 'quadratic', 'optics']);

    const stored = JSON.parse(localStorage.getItem(CUSTOM_VISUAL_MODES_KEY) || '[]');
    expect(stored[0].activities.map((activity: { activityId: string }) => activity.activityId))
      .toEqual(['scene.kinematics', 'scene.quadratic', 'scene.optics']);

    const select = host.querySelector<HTMLButtonElement>('.visual-author-list-item');
    select?.click();
    await nextTick();
    expect([...host.querySelectorAll<HTMLElement>('[data-activity-id]')]
      .map((item) => item.dataset.activityId))
      .toEqual(['scene.kinematics', 'scene.quadratic', 'scene.optics']);

    const parsed = parseCustomVisualModePackage(buildCustomVisualModePackage(saved));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.mode.activities.map((activity) => activity.activityId))
      .toEqual(['scene.kinematics', 'scene.quadratic', 'scene.optics']);
  });

  it('refuses to remove the last remaining activity', async () => {
    const remove = host.querySelector<HTMLButtonElement>('[data-activity-remove="scene.kinematics"]');
    if (!remove) throw new Error('Missing remove control');
    remove.click();
    await nextTick();
    const lastRemove = host.querySelector<HTMLButtonElement>('[data-activity-remove="scene.quadratic"]');
    if (!lastRemove) throw new Error('Missing last remove control');
    lastRemove.click();
    await nextTick();

    expect(host.querySelectorAll('[data-activity-id]')).toHaveLength(1);
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('至少需要保留一个活动');
  });

  it('adds a knowledge-game activity from the picker and keeps sceneIds scene-only', async () => {
    const gameInput = host.querySelector<HTMLInputElement>('.visual-author-games input');
    if (!gameInput) throw new Error('Missing knowledge-game checkbox');
    gameInput.checked = true;
    gameInput.dispatchEvent(new Event('change', { bubbles: true }));
    await nextTick();

    const activityIds = [...host.querySelectorAll<HTMLElement>('[data-activity-id]')]
      .map((item) => item.dataset.activityId);
    expect(activityIds).toContain('game.sorting-dispatch.v1');

    const save = [...host.querySelectorAll<HTMLButtonElement>('button')]
      .find((button) => button.textContent?.includes('保存模式'));
    save?.click();
    await nextTick();

    const saved = customVisualModes.value[0];
    expect(saved.activities.some((activity) =>
      activity.kind === 'knowledge-game' && activity.gameRef === 'game.sorting-dispatch.v1'))
      .toBe(true);
    // 知识游戏活动不进 sceneIds，sceneIds 只反映场景活动
    expect(saved.sceneIds).toEqual(['quadratic', 'kinematics']);

    // 取消勾选会移除该游戏活动，不影响场景活动
    const uncheck = host.querySelector<HTMLInputElement>('.visual-author-games input');
    if (!uncheck) throw new Error('Missing knowledge-game checkbox after save');
    uncheck.checked = false;
    uncheck.dispatchEvent(new Event('change', { bubbles: true }));
    await nextTick();
    expect([...host.querySelectorAll<HTMLElement>('[data-activity-id]')]
      .map((item) => item.dataset.activityId)).not.toContain('game.sorting-dispatch.v1');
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
