// @vitest-environment jsdom
import { createApp, nextTick, type App } from 'vue';
import { createMemoryHistory, createRouter, type Router } from 'vue-router';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import CustomVisualLearningWorkbench from './CustomVisualLearningWorkbench.vue';
import {
  customVisualModes,
  getCustomVisualMode,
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
      activities: [
        { activityId: 'scene.optics', kind: 'scene', sceneId: 'optics' },
        { activityId: 'scene.circuit', kind: 'scene', sceneId: 'circuit' },
      ],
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
    expect([...host.querySelectorAll<HTMLElement>('[data-visual-scene]')]
      .map((item) => item.dataset.visualScene)).toEqual(['optics', 'circuit']);
    expect(host.querySelector('[data-visual-scene="circuit"]')).toBeTruthy();
    expect(host.querySelector('[data-visual-scene="optics"]')).toBeTruthy();
    expect(host.textContent).toContain('编辑模式');
  });

  it('renders a legacy mode saved with only scene ids in the stored order', async () => {
    upsertCustomVisualMode({
      id: 'user-visual-legacy-order-abc123',
      name: '旧顺序模式',
      icon: 'Grid',
      description: '',
      activities: [],
      sceneIds: ['kinematics', 'circuit'],
      createdAt: 1_800_000_000_000,
      updatedAt: 1_800_000_000_000,
    });
    const legacy = getCustomVisualMode('user-visual-legacy-order-abc123');
    expect(legacy?.activities.map((activity) => activity.activityId))
      .toEqual(['scene.kinematics', 'scene.circuit']);
  });
});
