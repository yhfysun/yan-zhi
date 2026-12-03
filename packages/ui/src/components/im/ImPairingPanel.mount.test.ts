// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp, h, nextTick, type App } from 'vue';
import ElementPlus from 'element-plus';

const { get, post } = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
}));

vi.mock('../../api/client', () => ({
  api: { get, post },
}));

import ImPairingPanel from './ImPairingPanel.vue';

const tick = async () => {
  for (let index = 0; index < 5; index += 1) await nextTick();
};

function mount(): { host: HTMLElement; app: App } {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const app = createApp({
    render: () => h(ImPairingPanel as never, { connectorId: 'connector_ui' }),
  });
  app.use(ElementPlus);
  app.mount(host);
  return { host, app };
}

describe('ImPairingPanel', () => {
  beforeEach(() => {
    get.mockReset();
    post.mockReset();
    get.mockResolvedValue({ data: [] });
  });

  it('展示目标类型、有效期、空态和明确的配对入口', async () => {
    const { host, app } = mount();
    await tick();
    expect(host.textContent).toContain('一次性配对');
    expect(host.textContent).toContain('私聊身份');
    expect(host.textContent).toContain('目标群');
    expect(host.textContent).toContain('生成配对码');
    expect(host.textContent).toContain('还没有生成过配对码');
    const section = host.querySelector('.pairing-panel') as HTMLElement;
    const heading = host.querySelector('.pairing-head h3') as HTMLElement;
    expect(section.getAttribute('aria-labelledby')).toBe(heading.id);
    app.unmount();
  });

  it('读列表走连接器配对码端点，错误态可读', async () => {
    get.mockResolvedValue({ error: '读取失败' });
    const { host, app } = mount();
    await tick();
    expect(get).toHaveBeenCalledWith('/im/connectors/connector_ui/pairing-codes');
    expect(host.textContent).toContain('读取失败');
    expect(host.querySelector('[role="alert"]')).toBeTruthy();
    app.unmount();
  });

  it('源码遵守皮肤变量，列表只显示前缀且撤销走独立端点', async () => {
    const { readFileSync } = await import('node:fs');
    const { resolve } = await import('node:path');
    const { fileURLToPath } = await import('node:url');
    const here = resolve(fileURLToPath(import.meta.url), '..');
    const source = readFileSync(resolve(here, 'ImPairingPanel.vue'), 'utf8');
    expect(source).toContain('var(--skin-panel-bg');
    expect(source).toContain('var(--skin-input-bg');
    expect(source).toContain('item.codePrefix');
    expect(source).toContain('/pairing-codes/${encodeURIComponent(item.id)}/revoke');
    expect(source).toContain('/pair {{ latestCode.code }} confirm');
  });
});
