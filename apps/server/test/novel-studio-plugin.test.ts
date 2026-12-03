import { describe, expect, it } from 'vitest';
import { validateManifest } from '@yan-zhi/core';
import { BUILD_MODE_DEFS, PLUGIN_VIEW_LOADERS } from '../../../packages/ui/src/generated/build-modes';
import { novelStudioManifest, novelStudioModule, NOVEL_STUDIO_ID } from '../src/plugins/novel-studio.js';

describe('novel-studio mode plugin', () => {
  it('declares a mobile-capable novel mode and a resolvable route', () => {
    expect(() => validateManifest(novelStudioManifest)).not.toThrow();
    expect(novelStudioManifest.id).toBe(NOVEL_STUDIO_ID);
    expect(novelStudioManifest.contributes?.mode).toMatchObject({
      key: 'novel',
      route: '/novel',
      icon: 'EditPen',
      fallbackAgent: 'a_builtin_novel_agent',
    });
    expect(novelStudioManifest.contributes?.mode?.desktopOnly).not.toBe(true);

    const route = novelStudioManifest.contributes?.routes?.find((item) => item.path === '/novel');
    expect(route?.component).toBe('views/NovelWorkbench.vue');
    expect(PLUGIN_VIEW_LOADERS['views/NovelWorkbench.vue']).toBeTypeOf('function');

    const mode = BUILD_MODE_DEFS.find((item) => item.key === 'novel');
    expect(mode).toMatchObject({
      route: '/novel',
      pluginId: 'novel-studio',
    });
    expect(mode?.desktopOnly).not.toBe(true);
  });

  it('registers the project API on activation', async () => {
    const setups: Array<(app: unknown) => void> = [];
    const ctx = {
      id: NOVEL_STUDIO_ID,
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
    await novelStudioModule.activate(ctx as never);
    expect(setups).toHaveLength(1);
  });
});

