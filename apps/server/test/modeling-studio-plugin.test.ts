import { describe, expect, it } from 'vitest';
import { modelingStudioManifest } from '../src/plugins/modeling-studio.js';
import { modelingStudioScene } from '../src/plugins/modeling-studio/seed.js';

describe('modeling-studio plugin', () => {
  it('贡献独立建模工作室模式与工作台路由', () => {
    expect(modelingStudioManifest.id).toBe('modeling-studio');
    expect(modelingStudioManifest.contributes?.mode).toMatchObject({
      key: 'modeling-studio',
      label: '建模工作室',
      route: '/modeling-studio',
      fallbackAgent: 'a_builtin_design_agent',
    });
    expect(modelingStudioManifest.contributes?.routes).toContainEqual({
      path: '/modeling-studio',
      name: 'modeling-studio',
      component: 'views/ModelingStudioWorkbench.vue',
    });
    expect(modelingStudioScene.prompt).toContain('yanzhi.free-model v1');
    expect(modelingStudioScene.prompt).toContain('点线面');
  });
});
