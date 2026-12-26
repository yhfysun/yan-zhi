import { describe, expect, it } from 'vitest';
import { cncStudioManifest } from '../src/plugins/cnc-studio.js';
import { THREEMF_TOOLS } from '../src/plugins/cnc-studio/threemf-tools.js';

describe('cnc-studio plugin', () => {
  it('贡献 /cnc-studio 模式与工作台路由', () => {
    expect(cncStudioManifest.id).toBe('cnc-studio');
    expect(cncStudioManifest.contributes?.mode).toMatchObject({
      key: 'cnc-studio',
      label: '数控工作室',
      route: '/cnc-studio',
      fallbackAgent: 'a_builtin_design_agent',
    });
    expect(cncStudioManifest.contributes?.routes).toContainEqual({
      path: '/cnc-studio',
      name: 'cnc-studio',
      component: 'views/CncStudioWorkbench.vue',
    });
    expect(cncStudioManifest.description).toContain('3MF 网格检查/修复/孔径调整');
    expect(THREEMF_TOOLS.map((tool) => tool.name)).toEqual([
      'threemf_inspect',
      'threemf_repair',
      'threemf_resize_holes',
    ]);
  });
});
