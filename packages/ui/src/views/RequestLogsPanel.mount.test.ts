// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { createApp, h, type App } from 'vue';
import ElementPlus from 'element-plus';
import RequestLogsPanel from './RequestLogsPanel.vue';
import LlmLogs from './LlmLogs.vue';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const get = vi.fn(async (url: string) => {
  if (url.includes('/llm/request-logs/options')) {
    return { data: {
      apps: [{ value: 'WorkBuddy', cnt: 3 }, { value: '言智', cnt: 2 }],
      platforms: [{ value: 'p1', label: '会话日志', cnt: 5 }],
      models: [{ value: 'hy4.1-flash', label: 'hy4.1-flash', cnt: 5 }],
      statusCodes: [{ value: 200, cnt: 4 }, { value: 429, cnt: 1 }],
    } };
  }
  if (url.includes('/llm/request-logs/overview')) {
    return { data: { requests: 4575, apps: 2, platforms: 3, models: 4, tokens: 1000, costCny: 0.85 } };
  }
  if (url.includes('/llm/request-logs')) {
    return { data: {
      total: 1,
      items: [{
        id: 'r1', createdAt: 1_795_000_000_000, app: 'WorkBuddy', platformName: '会话日志',
        modelName: 'hy4.1-flash', statusCode: 200, unpriced: true, costCny: 0,
        inputTokens: 1483, outputTokens: 1218, cacheReadTokens: 178000,
        firstTokenMs: 420, speedTps: 62.3,
      }],
    } };
  }
  return { data: { items: [], total: 0, users: [], conversations: [], models: [], calls: 0, tokens: 0, users: 0 } };
});

vi.mock('../api/client', () => ({ api: { get: (...args: any[]) => get(args[0] as string) } }));

async function settle() {
  for (let i = 0; i < 8; i++) await new Promise((r) => setTimeout(r, 0));
}

async function mountComponent(comp: unknown): Promise<App> {
  document.body.innerHTML = '';
  const app: App = createApp({ render: () => h(comp as never) });
  app.use(ElementPlus);
  const host = document.createElement('div');
  document.body.appendChild(host);
  app.mount(host);
  await settle();
  return app;
}

describe('RequestLogsPanel', () => {
  it('展示截图全部 11 列与汇总计数，筛选固定顶部、列表独立滚动', async () => {
    const app = await mountComponent(RequestLogsPanel);
    const text = document.body.textContent || '';
    for (const col of ['时间', '应用', '供应商', '模型', '成本', '新增输入', '输出', '缓存命中', '速度', '首字', '状态码']) {
      expect(text).toContain(col);
    }
    expect(text).toContain('请求日志');
    expect(text).toContain('4,575');
    expect(text).toContain('未定价');
    expect(text).toContain('WorkBuddy');
    expect(text).toContain('会话日志');
    expect(text).toContain('hy4.1-flash');
    expect(text).toContain('178.0K');
    expect(text).toContain('62.3 tok/s');
    expect(text).toContain('420ms');
    expect(text).toContain('状态码');

    const filters = document.querySelector('.rl-filters');
    const tableWrap = document.querySelector('.rl-table-wrap');
    expect(filters).not.toBeNull();
    expect(tableWrap).not.toBeNull();
    expect((filters as Element).compareDocumentPosition(tableWrap as Node) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const css = readFileSync(resolve(process.cwd(), 'src/views/RequestLogsPanel.vue'), 'utf8');
    expect(css).toContain('.rl-filters');
    expect(css).toContain('flex-shrink: 0');
    expect(css).toContain('.rl-table-wrap');
    expect(css).toContain('overflow: auto');
    expect(css).toContain('position: sticky');
    app.unmount();
  });

  it('LlmLogs 默认打开请求日志，并可切回交互日志', async () => {
    const app = await mountComponent(LlmLogs);
    expect(document.body.textContent).toContain('请求日志');
    expect(document.querySelector('.rl-table')).not.toBeNull();
    const buttons = Array.from(document.querySelectorAll('.logs-view-switch button')) as HTMLButtonElement[];
    expect(buttons.map((b) => b.textContent)).toEqual(['请求日志', '交互日志']);
    buttons[1].click();
    await settle();
    expect(document.body.textContent).toContain('LLM 交互日志');
    expect(document.querySelector('.rl-table')).toBeNull();
    app.unmount();
  });
});
