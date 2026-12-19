import { describe, expect, it } from 'vitest';
import { electronicsStudioManifest } from '../src/plugins/electronics-studio.js';

describe('electronics-studio plugin', () => {
  it('贡献桌面 Pro 模式、工作台路由与电子工坊元数据', () => {
    expect(electronicsStudioManifest.id).toBe('electronics-studio');
    expect(electronicsStudioManifest.contributes?.mode).toMatchObject({
      key: 'electronics-studio',
      label: '电子工坊',
      route: '/electronics-studio',
      desktopOnly: true,
      fallbackAgent: 'a_builtin_code_agent',
    });
    expect(electronicsStudioManifest.contributes?.routes).toContainEqual({
      path: '/electronics-studio',
      name: 'electronics-studio',
      component: 'views/ElectronicsWorkbench.vue',
    });
  });
});
