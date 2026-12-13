import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { visualLearningModeManifest } from '../src/plugins/visual-learning-mode.js';

const ROOT = resolve(__dirname, '../../..');
const MODES = JSON.parse(readFileSync(resolve(ROOT, 'build/modes.catalog.json'), 'utf8'));
const PLUGINS = JSON.parse(readFileSync(resolve(ROOT, 'build/plugins.catalog.json'), 'utf8'));
const MOBILE = JSON.parse(readFileSync(resolve(ROOT, 'build/mobile.catalog.json'), 'utf8'));
const LICENSE = readFileSync(resolve(ROOT, 'apps/server/src/license.ts'), 'utf8');

describe('visual learning top-level mode', () => {
  it('contributes a standalone mode and route instead of nesting under learning', () => {
    expect(visualLearningModeManifest.id).toBe('visual-learning-mode');
    expect(visualLearningModeManifest.contributes?.mode).toMatchObject({
      key: 'visual-learning',
      label: '视觉学习模式',
      route: '/visual-learning',
    });
    expect(visualLearningModeManifest.contributes?.routes).toContainEqual({
      path: '/visual-learning',
      name: 'visual-learning',
      component: 'views/VisualLearningWorkbench.vue',
    });
  });

  it('is registered in desktop, mobile and plugin catalogs', () => {
    expect(MODES.modes['visual-learning']).toMatchObject({
      route: '/visual-learning',
      pluginId: 'visual-learning-mode',
      entry: 'views/VisualLearningWorkbench.vue',
    });
    expect(PLUGINS.plugins['visual-learning-mode']).toMatchObject({
      modeKey: 'visual-learning',
      route: '/visual-learning',
    });
    // mobile.catalog v2 起是 profiles 结构：视觉学习在 default 与 learning 两个发行档
    const mobileProfileModes = Object.values(MOBILE.profiles)
      .flatMap((profile: { modes?: string[] }) => profile.modes ?? []);
    expect(mobileProfileModes).toContain('visual-learning');
    const mobileProfilePlugins = Object.values(MOBILE.profiles)
      .flatMap((profile: { plugins?: string[] }) => profile.plugins ?? []);
    expect(mobileProfilePlugins).toContain('visual-learning-mode');
    expect(LICENSE).toContain("'visual-learning'");
  });
});
