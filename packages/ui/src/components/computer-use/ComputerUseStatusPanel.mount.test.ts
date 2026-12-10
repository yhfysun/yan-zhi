// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp, h, nextTick, type App } from 'vue';
import ElementPlus from 'element-plus';

const getComputerBackendStatus = vi.fn();
vi.mock('./computer-use-api', () => ({
  getComputerBackendStatus: (...args: unknown[]) => getComputerBackendStatus(...args),
}));

import ComputerUseStatusPanel from './ComputerUseStatusPanel.vue';

const apps: App[] = [];
const flush = async () => {
  for (let i = 0; i < 8; i++) {
    await Promise.resolve();
    await nextTick();
  }
};

function mount() {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const app = createApp({ render: () => h(ComputerUseStatusPanel as never) });
  app.use(ElementPlus);
  app.mount(host);
  apps.push(app);
  return { host, app };
}

afterEach(() => {
  while (apps.length) apps.pop()?.unmount();
  document.body.innerHTML = '';
  vi.clearAllMocks();
});

describe('ComputerUseStatusPanel', () => {
  it('展示选择/可用/版本/限制与回退原因', async () => {
    getComputerBackendStatus.mockResolvedValue({
      ok: true,
      choice: 'auto',
      selected: 'native',
      activeBackend: 'native',
      fallbackReason: 'cua_driver_unavailable',
      escalationPolicy: { mode: 'auto', effects: ['read', 'local_write'] },
      backends: [
        {
          backend: 'cua-driver',
          available: false,
          driverVersion: '0.8.1',
          contractVersion: '2026-12',
          capabilities: ['background'],
          limitations: ['驱动未安装'],
          reason: 'driver_missing',
        },
        {
          backend: 'native',
          available: true,
          capabilities: ['uia.tree', 'input.coordinate'],
          limitations: ['输入前通常会抢焦点'],
        },
      ],
    });
    const { host } = mount();
    await flush();

    expect(host.textContent).toContain('电脑操作后端');
    expect(host.textContent).toContain('自动选择');
    expect(host.textContent).toContain('原生后端');
    expect(host.textContent).toContain('不可用');
    expect(host.textContent).toContain('0.8.1');
    expect(host.textContent).toContain('cua_driver_unavailable');
    expect(host.textContent).toContain('输入前通常会抢焦点');
    expect(host.textContent).toContain('前台升级');
  });

  it('诊断失败时有重试入口，不显示空白面板', async () => {
    getComputerBackendStatus.mockRejectedValue(new Error('插件未启用'));
    const { host } = mount();
    await flush();

    expect(host.textContent).toContain('无法读取后端状态');
    expect(host.textContent).toContain('插件未启用');
    expect([...host.querySelectorAll('button')].some(button => button.textContent?.includes('重新诊断'))).toBe(true);
  });
});
