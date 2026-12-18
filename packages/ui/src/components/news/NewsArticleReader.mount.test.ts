// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { createApp, h, type App } from 'vue';
import NewsArticleReader from './NewsArticleReader.vue';

const ITEM = {
  id: 'n1',
  title: 'TP-LINK 新品资讯',
  summary: 'IT之家 12 月 18 日消息，TP-LINK 本周推出两款 Wi-Fi 7 企业级无线接入点新品，分别覆盖不同安装场景并支持 PoE 供电。',
  source: 'IT之家',
  category: 'tech' as const,
  categoryLabel: '科技',
  publishedAt: Date.now(),
  url: 'https://www.ithome.com/example',
};

let app: App | null = null;

afterEach(() => {
  app?.unmount();
  app = null;
  document.body.innerHTML = '';
});

function mountReader(blocks: Array<{ type: 'paragraph'; text: string }>, contentStatus: 'full' | 'summary'): HTMLElement {
  const host = document.createElement('div');
  document.body.appendChild(host);
  app = createApp({
    render: () => h(NewsArticleReader as any, {
      item: ITEM,
      article: {
        item: ITEM,
        blocks,
        coverImage: '',
        contentStatus,
        fetchedAt: Date.now(),
        copyrightNote: '版权归原作者所有。',
      },
      loading: false,
      error: '',
    }),
  });
  app.mount(host);
  return host;
}

describe('NewsArticleReader', () => {
  it('正文回退为 RSS 摘要时只展示一次，不重复渲染导语', () => {
    const host = mountReader([{ type: 'paragraph', text: ITEM.summary }], 'summary');
    expect(host.querySelector('.news-reader-dek')).toBeNull();
    expect(host.querySelector('.news-reader-body')?.textContent).toContain('TP-LINK 本周推出两款');
  });

  it('完整正文与摘要不同时仍同时展示导语和正文', () => {
    const host = mountReader([{ type: 'paragraph', text: '完整正文包含摘要之外的更多产品细节。' }], 'full');
    expect(host.querySelector('.news-reader-dek')?.textContent).toContain('TP-LINK 本周推出两款');
    expect(host.querySelector('.news-reader-body')?.textContent).toContain('更多产品细节');
  });
});
