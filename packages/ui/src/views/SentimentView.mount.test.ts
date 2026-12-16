// @vitest-environment jsdom
// 舆情页真实挂载守门测试：两 tab / 文章走应用内正文阅读器 / 摘要已入库 / 图表带坐标轴。
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createApp, h, nextTick } from 'vue';
import { createPinia, setActivePinia } from 'pinia';
import ElementPlus from 'element-plus';
import * as Icons from '@element-plus/icons-vue';

const { openBrowserUrlMock, echartsInitMock, setOptionMock, disposeMock } = vi.hoisted(() => ({
  openBrowserUrlMock: vi.fn(),
  echartsInitMock: vi.fn(),
  setOptionMock: vi.fn(),
  disposeMock: vi.fn(),
}));

// usePlatform 从 core/platform/types 取适配器；mock 掉避免 setup 阶段 warn 噪音
vi.mock('@yan-zhi/core/platform/types', () => ({
  getPlatformAdapter: () => ({ platform: 'desktop' }),
}));
vi.mock('klinecharts', () => ({
  init: () => ({ setDataLoader: vi.fn(), createIndicator: vi.fn(), resetData: vi.fn(), setPaneOptions: vi.fn() }),
  dispose: vi.fn(),
}));
vi.mock('echarts/core', () => ({ use: vi.fn(), init: echartsInitMock, dispose: disposeMock }));
vi.mock('echarts/charts', () => ({ BarChart: {}, LineChart: {}, PieChart: {} }));
vi.mock('echarts/components', () => ({
  GridComponent: {}, TooltipComponent: {}, LegendComponent: {},
  DataZoomComponent: {}, GraphicComponent: {}, MarkLineComponent: {},
}));
vi.mock('echarts/renderers', () => ({ CanvasRenderer: {} }));

import Sentiment from './Sentiment.vue';
import { api } from '../api/client';
import { useChatStore } from '../stores/chat';

const COUNTS = { positive: 7, neutral: 6, negative: 2 };
const POINTS = [
  { date: '2026-12-13', positive: 2, neutral: 3, negative: 1 },
  { date: '2026-12-14', positive: 5, neutral: 1, negative: 0 },
];
const RECORDS = [{
  id: 'n1', url: 'https://example.com/a', title: '测试文章',
  summary: '这是一段已入库的摘要内容', source: '中国新闻网',
  published_at: Date.now(), companies: [],
  sentiment: 'positive', score: 1, method: 'rule',
}];
const ARTICLE = {
  item: {
    id: 'n1', title: '测试文章', summary: '这是一段已入库的摘要内容', source: '中国新闻网',
    category: 'finance' as const, categoryLabel: '舆情',
    publishedAt: RECORDS[0].published_at, url: RECORDS[0].url,
  },
  blocks: [{ type: 'paragraph' as const, text: '这是提取后的正文段落。' }],
  coverImage: '',
  contentStatus: 'full' as const,
  fetchedAt: Date.now(),
  copyrightNote: '',
};

beforeEach(() => {
  document.body.innerHTML = '';
  vi.restoreAllMocks();
  vi.spyOn(api, 'get').mockImplementation(async (url: string) => {
    // ★ /news/article 必须排在 /news 之前：舆情正文提取复用资讯流同一路由
    if (url.includes('/news/article')) return { data: ARTICLE };
    if (url.includes('/companies')) return { data: [] };
    if (url.includes('/trend')) return { data: { trend: POINTS, counts: COUNTS } };
    if (url.includes('/news')) return { data: RECORDS };
    if (url.includes('/kline')) return { data: [] };
    return { data: [] };
  });
  echartsInitMock.mockReset();
  echartsInitMock.mockImplementation(() => ({ setOption: setOptionMock, resize: vi.fn() }));
  setOptionMock.mockReset();
  disposeMock.mockReset();
});

async function settle(times = 8): Promise<void> {
  for (let i = 0; i < times; i++) await nextTick();
  await new Promise((r) => setTimeout(r, 0));
  for (let i = 0; i < times; i++) await nextTick();
}

async function mountPage() {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const pinia = createPinia();
  setActivePinia(pinia);
  const app = createApp({ render: () => h(Sentiment as never) });
  app.use(pinia);
  app.use(ElementPlus);
  for (const [name, comp] of Object.entries(Icons)) app.component(name, comp as never);
  // ★ 组件 setup 里 useChatStore() 取的是 activePinia 上的实例，spy 必须挂到同一实例
  const store = useChatStore();
  openBrowserUrlMock.mockReset();
  openBrowserUrlMock.mockResolvedValue(true);
  vi.spyOn(store, 'openBrowserUrl').mockImplementation(openBrowserUrlMock);
  app.mount(host);
  await settle();
  return { app, host };
}

describe('舆情分析页（真实挂载）', () => {
  it('主区拆成「资讯列表 / 数据图表」两个 tab', async () => {
    const { app, host } = await mountPage();
    const labels = Array.from(host.querySelectorAll('.el-tabs__item')).map((e) => e.textContent?.trim());
    expect(labels).toEqual(['资讯列表', '数据图表']);
    app.unmount();
  });

  it('★ 文章点击走应用内正文阅读，不再借道聊天预览窗拽走视图', async () => {
    const { app, host } = await mountPage();
    const link = host.querySelector('.sentiment-news-title') as HTMLAnchorElement | null;
    expect(link).toBeTruthy();
    expect(link!.getAttribute('href')).toBe(RECORDS[0].url);
    expect(link!.getAttribute('target')).toBeNull();
    const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null);
    link!.click();
    await settle();
    // 旧路径（openBrowserUrl → 聊天预览窗，会把用户拽进办公会话）必须保持禁用
    expect(openBrowserUrlMock).not.toHaveBeenCalled();
    expect(openSpy).not.toHaveBeenCalled();
    // 阅读器覆盖层挂在 body（Teleport），显示提取后的正文标题与段落
    const overlay = document.querySelector('.sentiment-reader-overlay');
    expect(overlay).toBeTruthy();
    expect(document.querySelector('#news-reader-title')?.textContent).toContain('测试文章');
    expect(document.querySelector('.news-reader-body')?.textContent).toContain('提取后的正文段落');
    // 「返回资讯」关闭覆盖层，回到舆情列表
    (overlay!.querySelector('.news-reader-back') as HTMLButtonElement).click();
    await settle();
    expect(document.querySelector('.sentiment-reader-overlay')).toBeNull();
    app.unmount();
  });

  it('★ 文章已入库：列表渲染摘要与「已入库」标识', async () => {
    const { app, host } = await mountPage();
    expect(host.querySelector('.sentiment-news-summary')?.textContent).toContain('已入库的摘要内容');
    expect(host.querySelector('.sentiment-saved')?.textContent).toContain('已入库');
    app.unmount();
  });

  it('切到「数据图表」tab：三张 echarts 图带坐标轴 / 图例 / 基准线', async () => {
    const { app, host } = await mountPage();
    const items = host.querySelectorAll('.el-tabs__item');
    (items[1] as HTMLElement).click();
    await settle(12);
    expect(host.querySelectorAll('.sentiment-chart')).toHaveLength(3);
    expect(echartsInitMock).toHaveBeenCalledTimes(3);
    const options = setOptionMock.mock.calls.map((c: any[]) => c[0]);
    expect(options[0].xAxis.type).toBe('category');
    expect(options[0].yAxis.type).toBe('value');
    expect(options[0].legend.data).toHaveLength(3);
    expect(options[1].series[0].type).toBe('pie');
    expect(options[2].series[0].markLine.data[0].yAxis).toBe(50);
    app.unmount();
  });
});
