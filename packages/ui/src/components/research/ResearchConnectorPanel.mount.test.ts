// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp, nextTick, type App } from 'vue';
import ElementPlus from 'element-plus';
import ResearchConnectorPanel from './ResearchConnectorPanel.vue';

const apiMock = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
}));

vi.mock('../../api/client', () => ({ api: apiMock }));

let app: App | null = null;

function mountPanel() {
  const host = document.createElement('div');
  document.body.appendChild(host);
  app = createApp(ResearchConnectorPanel);
  app.use(ElementPlus);
  app.mount(host);
  return host;
}

beforeEach(() => {
  vi.clearAllMocks();
  apiMock.get.mockImplementation(async (path: string) => {
    if (path.startsWith('/research/status')) {
      return {
        data: {
          available: true,
          provider: 'builtin',
          version: '1.0.0',
          readOnly: true,
          message: '言智内置联网调研已就绪。',
        },
      };
    }
    return {
      data: [
        { key: 'web', name: '网页与语义搜索', tier: 'default', description: '网页正文', actions: ['search', 'read'], status: 'ready', limitation: '' },
        { key: 'xiaohongshu', name: '小红书', tier: 'optional', description: '公开索引', actions: ['search'], status: 'limited', limitation: '不读取登录内容' },
      ],
    };
  });
});

afterEach(() => {
  app?.unmount();
  app = null;
  document.body.innerHTML = '';
});

describe('ResearchConnectorPanel', () => {
  it('shows built-in connector status, channel tiers, and read-only tool contracts', async () => {
    const host = mountPanel();
    await nextTick();
    await vi.waitFor(() => expect(host.textContent).toContain('内置只读连接器已就绪'));
    expect(host.textContent).toContain('无需安装');
    expect(host.textContent).toContain('默认渠道');
    expect(host.textContent).toContain('小红书');
    expect(host.textContent).toContain('research_search');
    expect(host.textContent).toContain('严格只读');
  });
});
