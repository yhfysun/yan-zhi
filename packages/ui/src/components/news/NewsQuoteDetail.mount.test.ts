// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp, h, nextTick, type App } from 'vue';

const apiState = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
}));

vi.mock('../../api/client', () => ({
  api: {
    get: apiState.get,
    post: apiState.post,
  },
}));

import NewsQuoteDetail from './NewsQuoteDetail.vue';

const DETAIL = {
  quote: {
    code: 'sh600519',
    name: '贵州茅台',
    price: 1485.75,
    previousClose: 1460.21,
    change: 25.54,
    changePercent: 1.75,
    updatedAt: Date.now(),
  },
  kline: [
    { date: '2026-12-17', open: 1450, close: 1460.21, high: 1470, low: 1445, volume: 1000 },
    { date: '2026-12-18', open: 1460.21, close: 1485.75, high: 1490, low: 1455, volume: 1200 },
  ],
  fetchedAt: Date.now(),
  source: '东方财富行情',
};

const ANALYSIS = {
  companyId: 'co1',
  companyName: '贵州茅台',
  stockCode: 'sh600519',
  asOfDate: '2026-12-18',
  bias: 'bullish',
  confidence: 'medium',
  summary: '短线量价配合改善，下一交易日偏强震荡。',
  reasons: ['收盘价站上 MA5', '量比回升'],
  risks: ['跌破 MA10 则判断失效'],
  technical: {
    latestClose: 1485.75,
    changePct: 1.75,
    fiveDayReturnPct: 3.2,
    volumeRatio: 1.18,
  },
  sentiment: { positive: 3, neutral: 2, negative: 1, total: 6 },
  source: 'llm',
  generatedAt: Date.now(),
};

let app: App | null = null;

beforeEach(() => {
  document.body.innerHTML = '';
  apiState.get.mockReset();
  apiState.post.mockReset();
  apiState.get.mockResolvedValue({ data: { items: [], pn: 1, hasMore: false } });
});

afterEach(() => {
  app?.unmount();
  app = null;
  document.body.innerHTML = '';
});

async function mountQuoteDetail(overrides: Record<string, unknown> = {}): Promise<HTMLElement> {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const props = {
    initialView: 'chart',
    quoteCode: 'sh600519',
    quoteName: '贵州茅台',
    detail: DETAIL,
    loading: false,
    error: '',
    wide: true,
    ...overrides,
  };
  app = createApp({
    render: () => h(NewsQuoteDetail as any, props),
  });
  app.mount(host);
  for (let i = 0; i < 4; i++) await nextTick();
  return host;
}

describe('资讯行情详情 · 一键分析', () => {
  it('把当前股票加入舆情档案、生成分析并显示入库结果', async () => {
    apiState.post.mockImplementation(async (url: string) => {
      if (url === '/sentiment/companies') {
        return { data: { id: 'co1', name: '贵州茅台', backfill: { klineSynced: 1 } } };
      }
      if (url === '/sentiment/companies/co1/kline/analyze') return { data: ANALYSIS };
      return { data: {} };
    });
    const host = await mountQuoteDetail();
    const button = host.querySelector<HTMLButtonElement>('.news-quote-analyze');
    expect(button).toBeTruthy();
    button!.click();

    await vi.waitFor(() => expect(host.querySelector('.news-quote-analysis')).toBeTruthy());
    expect(apiState.post).toHaveBeenNthCalledWith(1, '/sentiment/companies', {
      name: '贵州茅台',
      stockCode: 'sh600519',
    });
    expect(apiState.post).toHaveBeenNthCalledWith(2, '/sentiment/companies/co1/kline/analyze');
    expect(host.querySelector('.news-quote-analysis')?.textContent).toContain(ANALYSIS.summary);
    expect(host.querySelector('.news-quote-analysis-foot')?.textContent).toContain('已加入舆情档案并保存分析记录');
  });

  it('舆情回扫未同步 K 线时会补一次同步，再生成分析', async () => {
    apiState.post
      .mockResolvedValueOnce({
        data: { id: 'co2', name: '贵州茅台', backfill: { klineSynced: 0 }, backfillError: '资讯源暂不可用' },
      })
      .mockResolvedValueOnce({ data: { synced: 2 } })
      .mockResolvedValueOnce({ data: { ...ANALYSIS, companyId: 'co2' } });
    const host = await mountQuoteDetail();
    host.querySelector<HTMLButtonElement>('.news-quote-analyze')!.click();

    await vi.waitFor(() => expect(host.querySelector('.news-quote-analysis')).toBeTruthy());
    expect(apiState.post).toHaveBeenNthCalledWith(2, '/sentiment/companies/co2/kline/sync');
    expect(apiState.post).toHaveBeenNthCalledWith(3, '/sentiment/companies/co2/kline/analyze');
  });

  it('指数行情不显示企业一键分析', async () => {
    const host = await mountQuoteDetail({
      quoteCode: 'sh000001',
      quoteName: '上证指数',
      detail: {
        ...DETAIL,
        quote: { ...DETAIL.quote, code: 'sh000001', name: '上证指数' },
      },
    });
    expect(host.querySelector('.news-quote-analyze')).toBeNull();
  });
});
