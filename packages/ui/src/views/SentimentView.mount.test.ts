// @vitest-environment jsdom
// 舆情页真实挂载守门测试：两 tab / 文章走应用内正文阅读器 / 摘要已入库 / 图表带坐标轴。
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createApp, h, nextTick } from 'vue';
import { createPinia, setActivePinia } from 'pinia';
import ElementPlus from 'element-plus';
import * as Icons from '@element-plus/icons-vue';
import { useRoute } from 'vue-router';

const {
  openBrowserUrlMock, echartsInitMock, setOptionMock, disposeMock,
  klineInitMock, klineSetDataLoaderMock, klineSetSymbolMock, klineSetPeriodMock,
  klineCreateIndicatorMock, klineSetPaneOptionsMock, klineResetDataMock, klineGetSymbolMock,
  klineGetIndicatorsMock, klineOverrideIndicatorMock,
} = vi.hoisted(() => ({
  openBrowserUrlMock: vi.fn(),
  echartsInitMock: vi.fn(),
  setOptionMock: vi.fn(),
  disposeMock: vi.fn(),
  klineInitMock: vi.fn(),
  klineSetDataLoaderMock: vi.fn(),
  klineSetSymbolMock: vi.fn(),
  klineSetPeriodMock: vi.fn(),
  klineCreateIndicatorMock: vi.fn(),
  klineSetPaneOptionsMock: vi.fn(),
  klineResetDataMock: vi.fn(),
  klineGetSymbolMock: vi.fn(),
  klineGetIndicatorsMock: vi.fn(),
  klineOverrideIndicatorMock: vi.fn(),
}));

// 页面 setup 用 useRoute/useRouter 同步正文阅读 query；真实挂载测试需提供响应式路由桩
vi.mock('vue-router', async () => {
  const { reactive } = await import('vue');
  const route = reactive<{ query: Record<string, string>; path: string }>({ query: { read: '' }, path: '/' });
  const apply = (to: { query?: Record<string, string>; path?: string }) => {
    if (to?.query) route.query = { ...to.query };
    if (to?.path) route.path = to.path;
  };
  return {
    useRoute: () => route,
    useRouter: () => ({ push: vi.fn((to) => apply(to)), replace: vi.fn((to) => apply(to)), back: vi.fn() }),
  };
});
// usePlatform 从 core/platform/types 取适配器；mock 掉避免 setup 阶段 warn 噪音
vi.mock('@yan-zhi/core/platform/types', () => ({
  getPlatformAdapter: () => ({ platform: 'desktop' }),
}));
vi.mock('klinecharts', () => ({
  init: klineInitMock,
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
  published_at: Date.now(), companies: ['美光', '美光科技'],
  sentiment: 'positive', score: 2, method: 'llm',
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
const KLINE_ANALYSIS = {
  companyId: 'co-listed',
  companyName: '浦发银行',
  stockCode: 'sh600000',
  stockName: '浦发银行',
  asOfDate: '2026-12-17',
  horizon: 'next_trading_day' as const,
  bias: 'bullish' as const,
  confidence: 'medium' as const,
  summary: '短线均线偏强，下一交易日更可能维持偏强震荡，需观察量能能否延续。',
  reasons: ['收盘价位于 MA5 上方', 'MA5 高于 MA10'],
  risks: ['若跌破 MA10 则偏强判断失效', '突发消息可能改变短线走势'],
  technical: {
    latestDate: '2026-12-17', latestClose: 10.9, changePct: 3.81,
    ma5: 10.6, ma10: 10.4, ma20: 10.1, volume: 150000, volumeRatio: 1.25,
    fiveDayReturnPct: 4.2, twentyDayReturnPct: 8.1,
    support20: 9.6, resistance20: 11.2, barCount: 61,
  },
  sentiment: { windowDays: 30, positive: 4, neutral: 2, negative: 1, total: 7 },
  webSearch: {
    query: '浦发银行 600000',
    status: 'ok' as const,
    results: [{
      title: '浦发银行最新业务公告',
      url: 'https://finance.eastmoney.com/a/test.html',
      snippet: '浦发银行发布最新业务公告。',
      source: '测试财经',
      publishedAt: '2026-12-17 10:00:00',
    }],
    fetchedAt: Date.now(),
  },
  policySearch: {
    query: '浦发银行 行业 政策 发文 site:gov.cn',
    status: 'ok' as const,
    results: [{
      title: '国家金融监督管理总局关于做好科技金融服务的通知',
      url: 'https://www.nfra.gov.cn/cn/view/pages/test.html',
      snippet: '要求银行完善科技金融服务机制。',
      source: 'nfra.gov.cn',
      publishedAt: '2026-12-15',
      official: true,
    }],
    fetchedAt: Date.now(),
  },
  intelligence: {
    majorDirection: {
      stance: 'bullish' as const,
      summary: '政策面偏积极，但息差与资产质量仍需经营数据验证。',
      drivers: ['科技金融政策支持', '近期舆情偏积极'],
      watchpoints: ['关注配套细则和信贷投放节奏'],
    },
    industry: {
      stance: 'neutral' as const,
      summary: '银行业整体稳健，科技金融带来结构性机会，行业分化仍在延续。',
      opportunities: ['科技企业融资需求增长'],
      risks: ['净息差承压'],
      marketSignals: ['银行板块 +1.2%。', '以上仅反映市场轮动，不代表公司所属行业。'],
    },
    trend: {
      shortTerm: '近期舆情偏强，短线仍有消息面支撑。',
      mediumTerm: '中期方向取决于政策落地与盈利改善能否同步。',
      signals: ['政策信号明确'],
      counterSignals: ['若信贷投放低于预期则判断转弱'],
    },
    policy: {
      status: 'found' as const,
      summary: '监管通知强调完善科技金融服务机制，对具备科技客群基础的银行偏积极。',
      documents: [{
        title: '国家金融监督管理总局关于做好科技金融服务的通知',
        issuer: '国家金融监督管理总局',
        documentNumber: '',
        publishedAt: '2026-12-15',
        sourceUrl: 'https://www.nfra.gov.cn/cn/view/pages/test.html',
        sourceName: 'nfra.gov.cn',
        policyLevel: 'regulatory' as const,
        isOfficial: true,
        relevance: 'high' as const,
        keyRequirements: ['完善科技金融服务机制'],
        impact: '政策要求强化科技金融服务，可能带动相关信贷投放与产品创新。',
        affectedSegments: ['科技信贷', '综合金融服务'],
        watchpoints: ['关注配套细则与试点名单'],
      }],
    },
  },
  source: 'llm' as const,
  disclaimer: '以上内容基于历史行情与公开资讯自动生成，可能滞后或误判，仅供参考，不构成任何投资建议。',
  generatedAt: Date.now(),
};

beforeEach(() => {
  document.body.innerHTML = '';
  vi.restoreAllMocks();
  vi.spyOn(api, 'get').mockImplementation(async (url: string) => {
    // ★ /news/article 必须排在 /news 之前：舆情正文提取复用资讯流同一路由
    if (url.includes('/news/article')) return { data: ARTICLE };
    if (url.includes('/companies')) return { data: [] };
    if (url.includes('/analysis')) return { data: [] };
    if (url.includes('/trend')) return { data: { trend: POINTS, counts: COUNTS } };
    if (url.includes('/news')) return { data: RECORDS };
    if (url.includes('/kline')) return { data: [] };
    return { data: [] };
  });
  echartsInitMock.mockReset();
  echartsInitMock.mockImplementation(() => ({ setOption: setOptionMock, resize: vi.fn() }));
  setOptionMock.mockReset();
  disposeMock.mockReset();
  klineInitMock.mockReset();
  klineInitMock.mockImplementation(() => ({
    setDataLoader: klineSetDataLoaderMock,
    setSymbol: klineSetSymbolMock,
    getSymbol: klineGetSymbolMock,
    setPeriod: klineSetPeriodMock,
    createIndicator: klineCreateIndicatorMock,
    getIndicators: klineGetIndicatorsMock,
    overrideIndicator: klineOverrideIndicatorMock,
    setPaneOptions: klineSetPaneOptionsMock,
    resetData: klineResetDataMock,
  }));
  klineSetDataLoaderMock.mockReset();
  let mockSymbol: any = null;
  klineSetSymbolMock.mockReset();
  klineSetSymbolMock.mockImplementation((symbol: any) => { mockSymbol = symbol; });
  klineGetSymbolMock.mockReset();
  klineGetSymbolMock.mockImplementation(() => mockSymbol);
  klineSetPeriodMock.mockReset();
  klineCreateIndicatorMock.mockReset();
  klineCreateIndicatorMock.mockReturnValue('indicator_1');
  klineGetIndicatorsMock.mockReset();
  klineGetIndicatorsMock.mockReturnValue([{
    key: 'volume',
    figures: [
      { key: 'ma1', title: 'MA5: ', type: 'line' },
      { key: 'ma2', title: 'MA10: ', type: 'line' },
      { key: 'ma3', title: 'MA20: ', type: 'line' },
      { key: 'volume', title: 'VOLUME: ', type: 'bar' },
    ],
  }]);
  klineOverrideIndicatorMock.mockReset();
  klineSetPaneOptionsMock.mockReset();
  klineResetDataMock.mockReset();
});

async function settle(times = 8): Promise<void> {
  for (let i = 0; i < times; i++) await nextTick();
  await new Promise((r) => setTimeout(r, 0));
  for (let i = 0; i < times; i++) await nextTick();
}

async function mountPage() {
  const route = useRoute();
  route.query = { read: '' };
  route.path = '/';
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
  it('主区拆成「资讯列表 / 数据图表 / 分析记录」三个 tab', async () => {
    const { app, host } = await mountPage();
    const labels = Array.from(host.querySelectorAll('.el-tabs__item')).map((e) => e.textContent?.trim());
    expect(labels).toEqual(['资讯列表', '数据图表', '分析记录']);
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
    const back = overlay!.querySelector('.news-reader-back') as HTMLButtonElement;
    expect(back.textContent).toContain('返回舆情');
    const insight = overlay!.querySelector('.news-reader-insight');
    expect(insight?.textContent).toContain('大模型识别');
    expect(insight?.textContent).toContain('积极');
    expect(insight?.textContent).toContain('归属企业');
    expect(insight?.textContent).toContain('美光科技');
    // 「返回舆情」关闭覆盖层，回到舆情列表
    back.click();
    await settle();
    expect(document.querySelector('.sentiment-reader-overlay')).toBeNull();
    app.unmount();
  });

  it('★ 文章已入库：列表渲染摘要与「已入库」标识', async () => {
    const { app, host } = await mountPage();
    expect(host.querySelector('.sentiment-news-summary')?.textContent).toContain('已入库的摘要内容');
    expect(host.querySelector('.sentiment-saved')?.textContent).toContain('已入库');
    expect(host.querySelector('.sentiment-method-tag')?.textContent).toContain('大模型识别');
    expect(host.querySelector('.sentiment-news-entities')?.textContent).toContain('归属企业');
    expect(host.querySelector('.sentiment-news-entities')?.textContent).toContain('美光科技');
    app.unmount();
  });

  it('企业可取消选择：再点当前企业或点「全部企业」都回到全部范围', async () => {
    const company = {
      id: 'co1', name: '测试企业', aliases: [], stock_code: null, stock_name: null,
      is_listed: false, kline_synced_at: null,
      counts: { positive: 1, neutral: 0, negative: 0 },
    };
    (api.get as any).mockImplementation(async (url: string) => {
      if (url.includes('/companies')) return { data: [company] };
      if (url.includes('/trend')) return { data: { trend: POINTS, counts: COUNTS } };
      if (url.includes('/news')) return { data: RECORDS };
      return { data: [] };
    });
    const { app, host } = await mountPage();
    const all = host.querySelector('.sentiment-company-all') as HTMLButtonElement;
    const item = host.querySelector('.sentiment-company-item:not(.sentiment-company-all)') as HTMLButtonElement;
    expect(all.classList.contains('active')).toBe(true);
    item.click();
    await settle();
    expect(item.classList.contains('active')).toBe(true);
    expect(all.classList.contains('active')).toBe(false);
    item.click();
    await settle();
    expect(all.classList.contains('active')).toBe(true);
    expect(item.classList.contains('active')).toBe(false);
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

  it('★ K 线已落库时：设置 symbol/period 让 v10 加载数据，MA 叠主图、VOL 独立窗格', async () => {
    const company = {
      id: 'co-listed', name: '浦发银行', aliases: [], stock_code: 'sh600000', stock_name: '浦发银行',
      is_listed: true, kline_synced_at: Date.now(),
      counts: { positive: 1, neutral: 0, negative: 0 },
    };
    const secondCompany = {
      id: 'co-second', name: '微软', aliases: [], stock_code: 'usMSFT', stock_name: '微软',
      is_listed: true, kline_synced_at: Date.now(),
      counts: { positive: 1, neutral: 0, negative: 0 },
    };
    const bars = [
      { date: '2026-12-16', open: 10, high: 10.8, low: 9.9, close: 10.5, volume: 120000 },
      { date: '2026-12-17', open: 10.5, high: 11, low: 10.2, close: 10.9, volume: 150000 },
    ];
    (api.get as any).mockImplementation(async (url: string) => {
      if (url.includes('/companies')) return { data: [company, secondCompany] };
      if (url.includes('/trend')) return { data: { trend: POINTS, counts: COUNTS } };
      if (url.includes('/news')) return { data: RECORDS };
      if (url.includes('/kline')) return { data: bars.map((bar) => ({ ...bar })) };
      return { data: [] };
    });
    const { app, host } = await mountPage();
    (host.querySelector('.sentiment-company-item:not(.sentiment-company-all)') as HTMLElement).click();
    await settle();
    (host.querySelectorAll('.el-tabs__item')[1] as HTMLElement).click();
    await settle(12);

    expect(klineSetSymbolMock).toHaveBeenCalledWith(expect.objectContaining({
      ticker: 'sh600000',
      pricePrecision: 2,
      volumePrecision: 0,
    }));
    expect(klineInitMock).toHaveBeenCalledWith(
      expect.any(HTMLElement),
      expect.objectContaining({
        locale: 'zh-CN',
        formatter: expect.objectContaining({ formatBigNumber: expect.any(Function) }),
      }),
    );
    const chartOptions = klineInitMock.mock.calls[0][1];
    expect(chartOptions.formatter.formatBigNumber(2156000)).toBe('215.6万');
    expect(chartOptions.formatter.formatBigNumber(845000000)).toBe('8.45亿');
    expect(klineSetPeriodMock).toHaveBeenCalledWith({ span: 1, type: 'day' });
    expect(klineSetDataLoaderMock).toHaveBeenCalledTimes(1);
    const loader = klineSetDataLoaderMock.mock.calls[0][0];
    const callback = vi.fn();
    loader.getBars({ callback });
    expect(callback).toHaveBeenCalledWith([
      expect.objectContaining({ open: 10, close: 10.5, high: 10.8, low: 9.9, volume: 120000 }),
      expect.objectContaining({ open: 10.5, close: 10.9, high: 11, low: 10.2, volume: 150000 }),
    ]);
    expect(callback.mock.calls[0][0][0].timestamp).toBeLessThan(callback.mock.calls[0][0][1].timestamp);
    expect(klineCreateIndicatorMock).toHaveBeenNthCalledWith(
      1,
      { name: 'MA', calcParams: [5, 10, 20], paneId: 'candle_pane' },
      true,
    );
    expect(klineCreateIndicatorMock).toHaveBeenNthCalledWith(
      2,
      { name: 'VOL', paneId: 'volume_pane' },
    );
    const volumeOverride = klineOverrideIndicatorMock.mock.calls[0][0];
    expect(volumeOverride).toEqual(expect.objectContaining({
      name: 'VOL',
      paneId: 'volume_pane',
      shortName: '成交量',
    }));
    expect(volumeOverride.figures.map((figure: any) => figure.title)).toEqual([
      '均量5：',
      '均量10：',
      '均量20：',
      '成交量：',
    ]);
    expect(klineSetPaneOptionsMock).toHaveBeenCalledWith({ id: 'volume_pane', height: 80 });
    expect(klineResetDataMock).toHaveBeenCalled();

    // 切换企业后不改图表标题的旧实现会把新数据挂在旧股票代码下。
    (host.querySelectorAll('.sentiment-company-item:not(.sentiment-company-all)')[1] as HTMLElement).click();
    await settle(12);
    expect(klineSetSymbolMock).toHaveBeenLastCalledWith(expect.objectContaining({
      ticker: 'usMSFT',
      name: '微软',
    }));
    expect(host.querySelector('.sentiment-kline-title')?.textContent).toContain('usMSFT');
    app.unmount();
  });

  it('综合研判：点击按钮才请求模型，展示大方向、行业、趋势、政策发文与免责声明', async () => {
    const company = {
      id: 'co-listed', name: '浦发银行', aliases: [], stock_code: 'sh600000', stock_name: '浦发银行',
      is_listed: true, kline_synced_at: Date.now(),
      counts: { positive: 1, neutral: 0, negative: 0 },
    };
    (api.get as any).mockImplementation(async (url: string) => {
      if (url.includes('/companies')) return { data: [company] };
      if (url.includes('/trend')) return { data: { trend: POINTS, counts: COUNTS } };
      if (url.includes('/news')) return { data: RECORDS };
      if (url.includes('/kline')) return { data: [] };
      return { data: [] };
    });
    const postSpy = vi.spyOn(api, 'post').mockResolvedValue({ data: KLINE_ANALYSIS } as any);
    const { app, host } = await mountPage();
    (host.querySelector('.sentiment-company-item:not(.sentiment-company-all)') as HTMLElement).click();
    await settle();
    (host.querySelectorAll('.el-tabs__item')[1] as HTMLElement).click();
    await settle(12);
    expect(postSpy).not.toHaveBeenCalled();

    const analyzeButton = Array.from(host.querySelectorAll('.sentiment-kline-actions .el-button'))
      .find((node) => node.textContent?.includes('综合研判')) as HTMLButtonElement;
    expect(analyzeButton).toBeTruthy();
    analyzeButton.click();
    await settle(12);

    expect(postSpy).toHaveBeenCalledWith('/sentiment/companies/co-listed/analyze');
    const analysisCard = host.querySelector('.sentiment-analysis-card');
    expect(analysisCard).toBeTruthy();
    expect(analysisCard?.textContent).toContain('行业、趋势与政策');
    expect(analysisCard?.textContent).toContain('大方向判断');
    expect(analysisCard?.textContent).toContain('行业分析');
    expect(analysisCard?.textContent).toContain('行业板块快照');
    expect(analysisCard?.textContent).toContain('不代表公司所属行业');
    expect(analysisCard?.textContent).toContain('趋势判断');
    expect(analysisCard?.textContent).toContain('政府发文解读');
    expect(analysisCard?.textContent).toContain('官方原文');
    expect(analysisCard?.textContent).toContain('国家金融监督管理总局关于做好科技金融服务的通知');
    expect(analysisCard?.textContent).toContain('政策要求强化科技金融服务');
    expect(analysisCard?.textContent).toContain('偏强');
    expect(analysisCard?.textContent).toContain('置信度 中');
    expect(analysisCard?.textContent).toContain('若跌破 MA10 则偏强判断失效');
    expect(analysisCard?.textContent).toContain('已检索 1 条');
    expect(analysisCard?.textContent).toContain('浦发银行最新业务公告');
    expect(analysisCard?.querySelector('.sentiment-analysis-web a')?.getAttribute('href'))
      .toBe('https://finance.eastmoney.com/a/test.html');
    expect(analysisCard?.querySelector('.sentiment-policy-document a')?.getAttribute('href'))
      .toBe('https://www.nfra.gov.cn/cn/view/pages/test.html');
    expect(analysisCard?.textContent).toContain('仅供参考，不构成任何投资建议');
    app.unmount();
  });

  it('K 线切换企业：立即清掉旧图、显示加载态，并丢弃迟到的旧企业响应', async () => {
    const companyA = {
      id: 'co-a', name: '甲科技', aliases: [], stock_code: 'sh600001', stock_name: '甲科技',
      is_listed: true, kline_synced_at: Date.now(),
      counts: { positive: 1, neutral: 0, negative: 0 },
    };
    const companyB = {
      id: 'co-b', name: '乙汽车', aliases: [], stock_code: 'hk09999', stock_name: '乙汽车',
      is_listed: true, kline_synced_at: Date.now(),
      counts: { positive: 1, neutral: 0, negative: 0 },
    };
    let resolveA!: (value: any) => void;
    let resolveB!: (value: any) => void;
    (api.get as any).mockImplementation((url: string) => {
      if (url.includes('/companies')) return Promise.resolve({ data: [companyA, companyB] });
      if (url.includes('/trend')) return Promise.resolve({ data: { trend: POINTS, counts: COUNTS } });
      if (url.includes('/news')) return Promise.resolve({ data: RECORDS });
      if (url.includes('/kline') && url.includes('co-a')) return new Promise((resolve) => { resolveA = resolve; });
      if (url.includes('/kline') && url.includes('co-b')) return new Promise((resolve) => { resolveB = resolve; });
      return Promise.resolve({ data: [] });
    });
    const { app, host } = await mountPage();
    (host.querySelectorAll('.el-tabs__item')[1] as HTMLElement).click();
    await settle();
    const items = host.querySelectorAll('.sentiment-company-item:not(.sentiment-company-all)');
    (items[0] as HTMLElement).click();
    await settle(3);
    expect(host.querySelector('.sentiment-kline-loading')?.textContent).toContain('甲科技');
    (items[1] as HTMLElement).click();
    await settle(3);
    expect(host.querySelector('.sentiment-kline-title')?.textContent).toContain('hk09999');
    expect(host.querySelector('.sentiment-kline-loading')?.textContent).toContain('乙汽车');

    resolveB({
      data: [{ date: '2026-12-17', open: 20, high: 21, low: 19, close: 20.8, volume: 100000 }],
    });
    await settle(8);
    expect(host.querySelector('.sentiment-kline-range')?.textContent).toContain('2026-12-17（1 根）');
    expect(host.querySelector('.sentiment-kline-loading')).toBeNull();

    resolveA({
      data: [{ date: '2026-11-01', open: 10, high: 11, low: 9, close: 10.5, volume: 50000 }],
    });
    await settle(8);
    expect(host.querySelector('.sentiment-kline-range')?.textContent).toContain('2026-12-17（1 根）');
    expect(host.querySelector('.sentiment-kline-range')?.textContent).not.toContain('2026-11-01');
    app.unmount();
  });

  it('分析记录 tab：加载持久化记录并打开完整详情', async () => {
    const saved = { ...KLINE_ANALYSIS, recordId: 'sa_record_1' };
    (api.get as any).mockImplementation(async (url: string) => {
      if (url.includes('/analysis')) return { data: [saved] };
      if (url.includes('/companies')) return { data: [] };
      if (url.includes('/trend')) return { data: { trend: POINTS, counts: COUNTS } };
      if (url.includes('/news')) return { data: RECORDS };
      return { data: [] };
    });
    const { app, host } = await mountPage();
    (host.querySelectorAll('.el-tabs__item')[2] as HTMLElement).click();
    await settle(12);
    const record = host.querySelector('.sentiment-record-item');
    expect(record?.textContent).toContain('浦发银行');
    expect(record?.textContent).toContain('sh600000');
    expect(record?.textContent).toContain('下一交易日更可能维持偏强震荡');
    expect(record?.textContent).toContain('联网资料 1 条');
    (record?.querySelector('.el-button') as HTMLButtonElement).click();
    await settle(12);
    const detail = document.querySelector('.sentiment-record-detail');
    expect(detail?.textContent).toContain('主要依据');
    expect(detail?.textContent).toContain('浦发银行最新业务公告');
    expect(detail?.textContent).toContain('政府发文解读');
    expect(detail?.textContent).toContain('国家金融监督管理总局关于做好科技金融服务的通知');
    expect(detail?.textContent).toContain('仅供参考');
    app.unmount();
  });

  it('一键分析：覆盖全部企业，未上市企业也走综合研判并自动切到分析记录', async () => {
    const companyA = {
      id: 'co-a', name: '甲科技', aliases: [], stock_code: 'sh600001', stock_name: '甲科技',
      is_listed: true, kline_synced_at: Date.now(),
      counts: { positive: 1, neutral: 0, negative: 0 },
    };
    const companyB = {
      id: 'co-b', name: '乙汽车', aliases: [], stock_code: 'hk09999', stock_name: '乙汽车',
      is_listed: true, kline_synced_at: Date.now(),
      counts: { positive: 1, neutral: 0, negative: 0 },
    };
    const unlisted = {
      id: 'co-c', name: '未上市公司', aliases: [], stock_code: null, stock_name: null,
      is_listed: false, kline_synced_at: null,
      counts: { positive: 1, neutral: 0, negative: 0 },
    };
    const saved = { ...KLINE_ANALYSIS, companyId: 'co-a', companyName: '甲科技', stockCode: 'sh600001', stockName: '甲科技', recordId: 'sa_batch_1' };
    (api.get as any).mockImplementation(async (url: string) => {
      if (url.includes('/companies')) return { data: [companyA, companyB, unlisted] };
      if (url.includes('/analysis')) return { data: [saved] };
      if (url.includes('/trend')) return { data: { trend: POINTS, counts: COUNTS } };
      if (url.includes('/news')) return { data: RECORDS };
      return { data: [] };
    });
    const postSpy = vi.spyOn(api, 'post').mockImplementation(async (url: string) => {
      if (url.includes('/co-a/')) return { data: { ...KLINE_ANALYSIS, companyId: 'co-a', companyName: '甲科技', stockCode: 'sh600001', stockName: '甲科技' } } as any;
      if (url.includes('/co-b/')) return { data: { ...KLINE_ANALYSIS, companyId: 'co-b', companyName: '乙汽车', stockCode: 'hk09999', stockName: '乙汽车' } } as any;
      return { data: KLINE_ANALYSIS } as any;
    });
    const { app, host } = await mountPage();
    const batchButton = Array.from(host.querySelectorAll('.sentiment-actions .el-button'))
      .find((node) => node.textContent?.includes('一键分析')) as HTMLButtonElement;
    batchButton.click();
    await settle(8);
    expect(document.querySelectorAll('.batch-company-item')).toHaveLength(3);
    expect(document.querySelector('.batch-company-list')?.textContent).toContain('未上市公司');
    const selectAllButton = Array.from(document.querySelectorAll('.batch-analysis-toolbar .el-button'))
      .find((node) => node.textContent?.includes('全选')) as HTMLButtonElement;
    selectAllButton.click();
    await settle(3);
    const startButton = Array.from(document.querySelectorAll('.el-dialog .el-button'))
      .find((node) => node.textContent?.includes('开始分析')) as HTMLButtonElement;
    startButton.click();
    await settle(24);

    expect(postSpy).toHaveBeenCalledWith('/sentiment/companies/co-a/analyze');
    expect(postSpy).toHaveBeenCalledWith('/sentiment/companies/co-b/analyze');
    expect(postSpy).toHaveBeenCalledWith('/sentiment/companies/co-c/analyze');
    expect(host.querySelector('.el-tabs__item.is-active')?.textContent).toContain('分析记录');
    await settle(12);
    expect(host.querySelector('.sentiment-record-item')?.textContent).toContain('甲科技');
    app.unmount();
  });
});
