// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp, h, nextTick, type App } from 'vue';
import ElementPlus from 'element-plus';

const getComputerBackendStatus = vi.fn();
const getVoiceControlStatus = vi.fn();
const stopVoiceControlTask = vi.fn();
vi.mock('./computer-use-api', () => ({
  getComputerBackendStatus: (...args: unknown[]) => getComputerBackendStatus(...args),
  getVoiceControlStatus: (...args: unknown[]) => getVoiceControlStatus(...args),
  stopVoiceControlTask: (...args: unknown[]) => stopVoiceControlTask(...args),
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

beforeEach(() => {
  getVoiceControlStatus.mockResolvedValue({ enabled: true, active: null });
  stopVoiceControlTask.mockResolvedValue(true);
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

  it('展示活动语音任务并允许直接停止', async () => {
    getComputerBackendStatus.mockResolvedValue({
      ok: true,
      choice: 'auto',
      selected: 'cua-driver',
      activeBackend: 'cua-driver',
      backends: [],
    });
    getVoiceControlStatus.mockResolvedValue({
      enabled: true,
      active: {
        id: 'voice-active-1',
        mode: 'background',
        status: 'awaiting-confirm',
        transcript: '把邮件发出去',
        target: { title: '邮件 - 草稿' },
        currentStep: '点击发送',
        confirmation: { id: 'confirm-1', title: '点击发送', detail: 'external_send' },
      },
    });
    const { host } = mount();
    await flush();

    expect(host.textContent).toContain('语音电脑操控');
    expect(host.textContent).toContain('后台 · 自动执行');
    expect(host.textContent).toContain('等待确认');
    expect(host.textContent).toContain('邮件 - 草稿');
    expect(host.textContent).toContain('把邮件发出去');
    const stopButton = [...host.querySelectorAll('button')]
      .find(button => button.textContent?.includes('停止当前语音任务'));
    expect(stopButton).toBeTruthy();
    stopButton?.click();
    await flush();
    expect(stopVoiceControlTask).toHaveBeenCalledWith('voice-active-1');
    expect(host.textContent).toContain('当前没有活动语音任务');
  });
});
