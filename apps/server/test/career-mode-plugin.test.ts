import { describe, expect, it } from 'vitest';
import { validateManifest } from '@yan-zhi/core';
import { BUILD_MODE_DEFS, PLUGIN_VIEW_LOADERS } from '../../../packages/ui/src/generated/build-modes';
import { careerModeManifest, careerModeModule, CAREER_MODE_ID } from '../src/plugins/career-mode.js';

describe('career-mode plugin', () => {
  it('declares a desktop and mobile career workbench route', () => {
    expect(() => validateManifest(careerModeManifest)).not.toThrow();
    expect(careerModeManifest.id).toBe(CAREER_MODE_ID);
    expect(careerModeManifest.contributes?.mode).toMatchObject({
      key: 'career',
      route: '/career',
      icon: 'Suitcase',
      fallbackAgent: 'a_default_assistant',
    });
    expect(careerModeManifest.contributes?.mode?.desktopOnly).not.toBe(true);
    const route = careerModeManifest.contributes?.routes?.find((item) => item.path === '/career');
    expect(route?.component).toBe('views/CareerWorkbench.vue');
    expect(PLUGIN_VIEW_LOADERS['views/CareerWorkbench.vue']).toBeTypeOf('function');
    const mode = BUILD_MODE_DEFS.find((item) => item.key === 'career');
    expect(mode).toMatchObject({ route: '/career', pluginId: 'career-mode' });
    expect(mode?.desktopOnly).not.toBe(true);
  });

  it('keeps the no-auto-submit policy in the mode contract', () => {
    expect(careerModeModule.activate).toBeTypeOf('function');
    expect(careerModeManifest.description).toContain('不自动投递');
  });

  it('registers the career API when the mode activates', async () => {
    const setups: Array<(app: unknown) => void> = [];
    const ctx = {
      id: CAREER_MODE_ID,
      log: () => {},
      adapter: {},
      config: {},
      storage: { get: async () => undefined, set: async () => {}, delete: async () => {} },
      registerTool: () => ({ dispose: () => {} }),
      registerBackendRoute: (setup: (app: unknown) => void) => {
        setups.push(setup);
        return { dispose: () => {} };
      },
      registerWebSocket: () => ({ dispose: () => {} }),
    };
    await careerModeModule.activate(ctx as never);
    expect(setups).toHaveLength(1);
  });
});
