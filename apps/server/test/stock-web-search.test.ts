import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  buildPolicyWebSearchQuery,
  buildStockWebSearchQuery,
  isOfficialPolicyUrl,
  parseEastmoneyNewsSearch,
  rankPolicySearchResults,
  searchPolicyWebContext,
  searchStockWebContext,
} from '../src/services/stock-web-search.js';

const backendSearchMock = vi.hoisted(() => vi.fn());
vi.mock('../src/mcp/search-backend.js', () => ({
  getSearchBackendWithFallback: async () => ({
    search: backendSearchMock,
  }),
}));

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

beforeEach(() => {
  backendSearchMock.mockReset();
});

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
    expect(buildStockWebSearchQuery({ name: '未上市机器人公司' })).toBe('未上市机器人公司');
  });

  it('政策搜索词不混入证券代码，并优先限定政府域名', () => {
    expect(buildPolicyWebSearchQuery({
      name: '宇树科技',
      stockName: '宇树科技-W',
      stockCode: 'sh688836',
    }, true)).toBe('宇树科技 行业 政策 发文 site:gov.cn');
    expect(isOfficialPolicyUrl('https://www.miit.gov.cn/zwgk/test.html')).toBe(true);
    expect(isOfficialPolicyUrl('https://finance.eastmoney.com/a/test.html')).toBe(false);
  });

  it('政策结果排序：官方原文优先于媒体解读，并标记来源属性', () => {
    const ranked = rankPolicySearchResults([
      {
        title: '智能制造政策解读：哪些企业受益',
        url: 'https://finance.example.com/policy/1',
        snippet: '媒体解读智能制造政策。',
      },
      {
        title: '工业和信息化部关于推动智能制造发展的通知',
        url: 'https://www.miit.gov.cn/zwgk/notice.html',
        snippet: '部署智能工厂和工业互联网重点任务。',
      },
    ], 5);
    expect(ranked[0].official).toBe(true);
    expect(ranked[0].url).toContain('miit.gov.cn');
    expect(ranked[1].official).toBe(false);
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

  it('政策检索先命中政府域名，并保留官方原文标记', async () => {
    backendSearchMock.mockResolvedValue([
      {
        title: '关于推动智能制造高质量发展的通知',
        url: 'https://www.miit.gov.cn/zwgk/notice.html',
        snippet: '部署智能工厂和工业互联网重点任务。',
      },
      {
        title: '媒体解读智能制造政策',
        url: 'https://finance.example.com/policy/1',
        snippet: '分析政策影响。',
      },
    ]);
    const result = await searchPolicyWebContext({
      name: '宇树科技',
      stockName: '宇树科技-W',
      stockCode: 'sh688836',
    });
    expect(result.status).toBe('ok');
    expect(result.query).toContain('site:gov.cn');
    expect(result.results[0].official).toBe(true);
    expect(result.results[0].url).toContain('miit.gov.cn');
    expect(backendSearchMock).toHaveBeenCalledTimes(1);
  });

  it('政府域名未命中时放宽到政策报道，并明确标成非官方来源', async () => {
    backendSearchMock.mockImplementation(async (query: string) => {
      if (query.includes('site:gov.cn')) {
        return [{
          title: '媒体解读产业政策',
          url: 'https://finance.example.com/policy/2',
          snippet: '尚未找到官方原文。',
        }];
      }
      return [{
        title: '媒体解读产业政策',
        url: 'https://finance.example.com/policy/2',
        snippet: '分析政策可能影响。',
      }];
    });
    const result = await searchPolicyWebContext({ name: '未上市科技企业' });
    expect(backendSearchMock).toHaveBeenCalledTimes(2);
    expect(result.query).not.toContain('site:gov.cn');
    expect(result.status).toBe('ok');
    expect(result.results[0].official).toBe(false);
  });
});
