// @vitest-environment jsdom
import { createApp, nextTick, type App } from 'vue';
import { createMemoryHistory, createRouter, type Router } from 'vue-router';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import CustomVisualLearningWorkbench from './CustomVisualLearningWorkbench.vue';
import {
  customVisualModes,
  upsertCustomVisualMode,
} from '../components/learning/visual/custom-visual-modes';

describe('CustomVisualLearningWorkbench', () => {
  let app: App | null = null;
  let host: HTMLElement;
  let router: Router;

  beforeEach(async () => {
    localStorage.clear();
    customVisualModes.value = [];
    upsertCustomVisualMode({
      id: 'user-visual-physics-lab-abc123',
      name: '物理实验',
      icon: 'Histogram',
      description: '电路与透镜',
      activities: [],
      sceneIds: ['circuit', 'optics'],
      createdAt: 1_800_000_000_000,
      updatedAt: 1_800_000_000_000,
    });
    host = document.createElement('div');
    document.body.appendChild(host);
    router = createRouter({
      history: createMemoryHistory(),
      routes: [
        {
          path: '/custom-visual/:modeKey',
          component: CustomVisualLearningWorkbench,
        },
        { path: '/visual-mode-author', component: { template: '<div />' } },
      ],
    });
    await router.push('/custom-visual/user-visual-physics-lab-abc123');
    await router.isReady();
    app = createApp(CustomVisualLearningWorkbench);
    app.use(router);
    app.mount(host);
    await nextTick();
  });

  afterEach(() => {
    app?.unmount();
    app = null;
    host.remove();
  });

  it('opens a custom profile as an independent mode with only its selected scenes', () => {
    expect(host.querySelector('[data-visual-mode]')?.classList.contains('is-embedded')).toBe(true);
    expect(host.textContent).toContain('物理实验');
    expect(host.querySelectorAll('[data-visual-scene]')).toHaveLength(2);
    expect(host.querySelector('[data-visual-scene="circuit"]')).toBeTruthy();
    expect(host.querySelector('[data-visual-scene="optics"]')).toBeTruthy();
    expect(host.textContent).toContain('编辑模式');
  });
});
