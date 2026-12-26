import { describe, expect, it, vi } from 'vitest';
import {
  desktopAppAdaptersManifest,
  desktopAppAdaptersModule,
} from '../src/plugins/desktop-app-adapters.js';
import { DESKTOP_APP_ADAPTER_TOOL_NAMES } from '../src/plugins/desktop-app-adapters/tools.js';

describe('desktop-app-adapters plugin', () => {
  it('声明六个真实后端工具并注册工具与本地路由', () => {
    expect(desktopAppAdaptersManifest).toMatchObject({
      id: 'desktop-app-adapters',
      permissions: ['fs', 'shell'],
    });
    expect(desktopAppAdaptersManifest.contributes?.tools).toEqual([...DESKTOP_APP_ADAPTER_TOOL_NAMES]);

    const registerTool = vi.fn(() => ({ dispose() {} }));
    const registerBackendRoute = vi.fn(() => ({ dispose() {} }));
    desktopAppAdaptersModule.activate({
      id: 'desktop-app-adapters',
      log: vi.fn(),
      adapter: {} as any,
      config: {},
      registerTool,
      registerBackendRoute,
      registerWebSocket: vi.fn(),
      storage: {} as any,
      emit: vi.fn(),
      on: vi.fn(),
    });
    expect(registerTool).toHaveBeenCalledTimes(DESKTOP_APP_ADAPTER_TOOL_NAMES.length);
    expect(registerBackendRoute).toHaveBeenCalledTimes(1);
  });
});
