// @vitest-environment jsdom
import { createApp, nextTick, type App } from 'vue';
import { createMemoryHistory, createRouter, type Router } from 'vue-router';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { VISUAL_LEARNING_SCENES } from '@yan-zhi/shared';
import VisualLearningWorkbench from './VisualLearningWorkbench.vue';

describe('VisualLearningWorkbench', () => {
  let app: App | null = null;
  let host: HTMLElement;
  let router: Router;

  beforeEach(() => {
    host = document.createElement('div');
    document.body.appendChild(host);
  });

  afterEach(() => {
    app?.unmount();
    app = null;
    host.remove();
  });

  async function mountWorkbench(path = '/visual-learning'): Promise<void> {
    router = createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: '/visual-learning', component: { template: '<div />' } },
        { path: '/learning-v2', component: { template: '<div />' } },
      ],
    });
    await router.push(path);
    await router.isReady();
    app = createApp(VisualLearningWorkbench);
    app.use(router);
    app.mount(host);
    await nextTick();
  }

  it('renders the visual learning mode as an independent embedded workbench', async () => {
    await mountWorkbench();
    expect(host.querySelector('[data-visual-mode]')?.classList.contains('is-embedded')).toBe(true);
    expect(host.querySelectorAll('[data-visual-scene]')).toHaveLength(VISUAL_LEARNING_SCENES.length);
    expect(host.querySelector('[data-visual-close]')).toBeNull();
  });

  it('opens the matching scene and keeps a return path when coming from learning', async () => {
    await mountWorkbench(
      '/visual-learning?subject=math&course=%E4%BA%8C%E6%AC%A1%E5%87%BD%E6%95%B0%EF%BC%9A%E5%8F%82%E6%95%B0%E5%A6%82%E4%BD%95%E6%94%B9%E5%8F%98%E5%9B%BE%E5%83%8F&from=learning',
    );
    await nextTick();
    await nextTick();
    expect(host.querySelector('.visual-learning-context')?.textContent).toContain('返回原课程');
    expect(host.querySelector('[data-visual-stage="quadratic"]')).toBeTruthy();
  });
});
