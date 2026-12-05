import { describe, expect, it } from 'vitest';
import { designStudioModule, designStudioManifest } from '../src/plugins/design-studio.js';

describe('design-studio plugin', () => {
  it('registers the independent mode, route and fixed design agent', () => {
    expect(designStudioManifest.contributes?.mode).toMatchObject({
      key: 'design-studio',
      label: '智造设计',
      route: '/design-studio',
      fallbackAgent: 'a_builtin_design_agent',
      chatPlacement: 'side',
    });
    expect(designStudioManifest.contributes?.routes).toContainEqual({
      path: '/design-studio',
      name: 'design-studio',
      component: 'views/DesignStudioWorkbench.vue',
    });
  });

  it('is a local review workbench and does not claim a CAD geometry kernel', () => {
    expect(designStudioManifest.description).toContain('AI 变更审阅');
    expect(designStudioManifest.description).not.toContain('B-Rep 内核已接入');
    expect(typeof designStudioModule.activate).toBe('function');
  });
});
