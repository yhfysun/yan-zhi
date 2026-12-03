// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp, h, nextTick, type App } from 'vue';
import ElementPlus from 'element-plus';
import ResearchToolStep from './ResearchToolStep.vue';

let app: App | null = null;

afterEach(() => {
  app?.unmount();
  app = null;
  document.body.innerHTML = '';
});

describe('ResearchToolStep', () => {
  it('renders a structured research step instead of the raw tool JSON', async () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const openSource = vi.fn();
    app = createApp({
      render: () => h(ResearchToolStep, {
        toolCall: {
          id: 'call-search',
          function: {
            name: 'research_search',
            arguments: JSON.stringify({ query: '官方资料' }),
          },
        },
        result: JSON.stringify({
          content: [{
            type: 'text',
            text: JSON.stringify({
              ok: true,
              partial: false,
              failures: [],
              items: [
                { sourceId: 'S1', channel: 'web', title: '官方规范', url: 'https://example.com/1' },
                { sourceId: 'S2', channel: 'github', title: '示例仓库', url: 'https://github.com/a/b' },
              ],
              budget: {
                action: 'search',
                used: 1,
                limit: 20,
                remaining: 19,
                maxSources: 30,
              },
            }),
          }],
          isError: false,
        }),
        onOpenSource: openSource,
      }),
    });
    app.use(ElementPlus);
    app.mount(host);
    await nextTick();

    expect(host.textContent).toContain('联合检索「官方资料」');
    expect(host.textContent).toContain('2 个来源');
    expect(host.textContent).toContain('配额 19/20');
    expect(host.textContent).not.toContain('"items"');

    const sourceButton = [...host.querySelectorAll('button')]
      .find((button) => button.textContent?.trim() === 'S2') as HTMLButtonElement;
    sourceButton.click();
    expect(openSource).toHaveBeenCalledWith('S2');
  });
});
