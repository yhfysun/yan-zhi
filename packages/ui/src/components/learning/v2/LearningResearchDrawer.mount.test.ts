// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp, h, nextTick, reactive, type App } from 'vue';
import ElementPlus from 'element-plus';
import LearningResearchDrawer from './LearningResearchDrawer.vue';

const apiMock = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
}));

vi.mock('../../../api/client', () => ({ api: apiMock }));

let app: App | null = null;

beforeEach(() => {
  vi.clearAllMocks();
  apiMock.get.mockImplementation(async (path: string) => {
    if (path === '/research/status') {
      return {
        data: {
          available: true,
          provider: 'builtin',
          version: '1.6.1',
          message: '已就绪',
        },
      };
    }
    return {
      data: [
        { key: 'web', name: '网页', tier: 'default', actions: ['search', 'read'], status: 'ready', limitation: '' },
        { key: 'bilibili', name: 'B 站', tier: 'default', actions: ['search', 'read'], status: 'ready', limitation: '' },
      ],
    };
  });
  apiMock.post.mockResolvedValue({
    data: {
      ok: true,
      partial: false,
      failures: [],
      items: [{
        id: 'source-1',
        channel: 'web',
        title: '官方规范',
        url: 'https://example.com/spec',
        author: 'Example',
        publishedAt: '2026-12-03',
        text: '用于核对当前步骤判断的公开资料。',
      }],
    },
  });
});

afterEach(() => {
  app?.unmount();
  app = null;
  document.body.innerHTML = '';
});

describe('LearningResearchDrawer', () => {
  it('searches in the current lesson and emits a citation without completing the course', async () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const props = reactive({
      open: false,
      subjectName: '编程',
      courseName: 'AI 编程',
      stepTitle: '来源边界',
      objective: '区分官方资料与个人经验',
      citedUrls: [] as string[],
    });
    const cited = vi.fn();
    app = createApp({
      render: () => h(LearningResearchDrawer, {
        ...props,
        onCite: cited,
        onClose: () => { props.open = false; },
      }),
    });
    app.use(ElementPlus);
    app.mount(host);

    props.open = true;
    await nextTick();
    await vi.waitFor(() => expect(host.textContent).toContain('查证当前步骤'));
    expect(host.querySelector('textarea')?.value).toContain('来源边界');

    (host.querySelector('.learning-research-submit') as HTMLButtonElement).click();
    await vi.waitFor(() => expect(host.textContent).toContain('官方规范'));

    const citeButton = [...host.querySelectorAll('.learning-source-foot button')]
      .find((button) => button.textContent?.includes('引用到本步')) as HTMLButtonElement;
    citeButton.click();
    expect(cited).toHaveBeenCalledWith([expect.objectContaining({ url: 'https://example.com/spec' })]);
    expect(host.textContent).toContain('来源只进入当前课时证据');
  });
});
