import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildStockWebSearchQuery,
  parseEastmoneyNewsSearch,
  searchStockWebContext,
} from '../src/services/stock-web-search.js';

const SAMPLE = `jQuery(${JSON.stringify({
  result: {
    cmsArticleWebOld: [
      {
        date: '2026-12-17 19:49:06',
        title: '<em>宇树科技</em>公布最新项目名单',
        content: '<em>宇树科技</em>今日公布项目评审结果 &amp; 后续安排。',
        mediaName: '科创板日报',
        url: 'https://finance.eastmoney.com/a/202612173958086184.html',
      },
      {
        date: '2026-12-17 18:00:00',
        title: '',
        content: '无标题应过滤',
        mediaName: '无效',
        url: 'https://example.com/invalid',
      },
    ],
  },
})})`;

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('股票分析联网检索', () => {
  it('搜索词去掉证券后缀并包含股票代码数字', () => {
    expect(buildStockWebSearchQuery({
      name: '宇树科技',
      stockName: '宇树科技-W',
      stockCode: 'sh688836',
    })).toBe('宇树科技 688836');
    expect(buildStockWebSearchQuery({
      name: '奇瑞',
      stockName: '奇瑞汽车',
      stockCode: 'hk09973',
    })).toBe('奇瑞汽车 09973');
  });

  it('解析东方财富 JSONP：清理标签/实体、保留来源时间并过滤坏条目', () => {
    const results = parseEastmoneyNewsSearch(SAMPLE, 5);
    expect(results).toEqual([{
      title: '宇树科技公布最新项目名单',
      url: 'https://finance.eastmoney.com/a/202612173958086184.html',
      snippet: '宇树科技今日公布项目评审结果 & 后续安排。',
      source: '科创板日报',
      publishedAt: '2026-12-17 19:49:06',
    }]);
  });

  it('联网成功时返回 ok 状态与可点击来源', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(SAMPLE, {
      status: 200,
      headers: { 'content-type': 'application/javascript' },
    })));
    const result = await searchStockWebContext({
      name: '宇树科技',
      stockName: '宇树科技-W',
      stockCode: 'sh688836',
    });
    expect(result.status).toBe('ok');
    expect(result.query).toBe('宇树科技 688836');
    expect(result.results[0].url).toContain('finance.eastmoney.com');
    expect(result.results[0].source).toBe('科创板日报');
  });
});
