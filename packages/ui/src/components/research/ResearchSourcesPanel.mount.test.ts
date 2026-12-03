// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { computed, createApp, h, nextTick, type App } from 'vue';
import { createPinia, setActivePinia } from 'pinia';
import ElementPlus from 'element-plus';
import ResearchSourcesPanel from './ResearchSourcesPanel.vue';
import { groupResearchSources, type ResearchBudget, type ResearchSourceGroup } from '../../utils/research-sources';
import { useResearchStore } from '../../stores/research';

const apiMock = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
}));

vi.mock('../../api/client', () => ({ api: apiMock }));

let app: App | null = null;

const groups: ResearchSourceGroup[] = [
  {
    channel: 'web',
    label: '网页',
    sources: [{
      sourceId: 'S1',
      channel: 'web',
      title: '官方规范',
      url: 'https://example.com/spec',
      author: 'Example',
      publishedAt: '2026-12-03',
      summary: '检索摘要',
      content: '',
      contentLoaded: false,
      truncated: false,
      toolCallId: 'call-search',
    }],
  },
  {
    channel: 'youtube',
    label: 'YouTube',
    sources: [{
      sourceId: 'S2',
      channel: 'youtube',
      title: '公开讲座',
      url: 'https://www.youtube.com/watch?v=fixture',
      author: '公开频道',
      publishedAt: '2026-12-02',
      summary: '公开视频摘要',
      content: '',
      contentLoaded: false,
      truncated: false,
      toolCallId: 'call-search',
    }],
  },
];

const budget: ResearchBudget = {
  action: 'search',
  used: 2,
  limit: 20,
  remaining: 18,
  resetAt: 1,
  maxSources: 30,
  maxChars: 40_000,
  timeoutMs: 25_000,
};

beforeEach(() => {
  vi.clearAllMocks();
  setActivePinia(createPinia());
  apiMock.post.mockResolvedValue({
    data: {
      ok: true,
      url: 'https://example.com/spec',
      sourceId: 'S1',
      budget: { ...budget, action: 'read', maxChars: 12_000 },
      items: [{
        sourceId: 'S1',
        channel: 'web',
        title: '官方规范',
        url: 'https://example.com/spec',
        author: 'Example',
        text: '清洗后的公开正文。\n\n[内容已截断：原长度 50000 字符]',
        images: ['https://example.com/image-1.jpg'],
        comments: [{
          author: '评论者',
          text: '公开评论内容',
          likes: 7,
        }],
      }],
    },
  });
});

afterEach(() => {
  app?.unmount();
  app = null;
  document.body.innerHTML = '';
});

async function mountPanel() {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const pinia = createPinia();
  setActivePinia(pinia);
  app = createApp({
    setup() {
      const researchStore = useResearchStore();
      const sources = computed(() => researchStore.mergeConversationSources(
        'conv-1',
        groups.flatMap((group) => group.sources),
      ));
      return () => h(ResearchSourcesPanel, {
        conversationId: 'conv-1',
        groups: groupResearchSources(sources.value),
        sources: sources.value,
        failures: [],
        budget,
      });
    },
  });
  app.use(pinia);
  app.use(ElementPlus);
  app.mount(host);
  await nextTick();
  return host;
}

describe('ResearchSourcesPanel', () => {
  it('groups sources by channel and reads cleaned content in place', async () => {
    const host = await mountPanel();
    expect(host.textContent).toContain('网页');
    expect(host.textContent).toContain('官方规范');
    expect(host.textContent).toContain('当前窗口剩余 18/20 次');
    expect(host.textContent).toContain('读取字幕');

    const readButton = [...host.querySelectorAll('button')]
      .find((button) => button.textContent?.includes('继续读取')) as HTMLButtonElement;
    readButton.click();

    await vi.waitFor(() => expect(apiMock.post).toHaveBeenCalledWith('/research/read', {
      url: 'https://example.com/spec',
      sourceId: 'S1',
      maxChars: 12_000,
      transcriptOnly: false,
    }));
    await vi.waitFor(() => expect(host.textContent).toContain('清洗后的公开正文。'));
    expect(host.textContent).toContain('内容已截断');
    expect(host.querySelector('img[alt*="图片 1"]')).not.toBeNull();
    expect(host.textContent).toContain('公开评论内容');
  });

  it('shows a retryable error when source reading is limited', async () => {
    apiMock.post.mockRejectedValueOnce(new Error('联网调研调用过于频繁，请稍后再试。'));
    const host = await mountPanel();

    const readButton = [...host.querySelectorAll('button')]
      .find((button) => button.textContent?.includes('继续读取')) as HTMLButtonElement;
    readButton.click();

    await vi.waitFor(() => expect(host.textContent).toContain('联网调研调用过于频繁，请稍后再试。'));
    expect(host.querySelector('[role="alert"]')).not.toBeNull();
    expect(host.textContent).toContain('继续读取');
  });
});
