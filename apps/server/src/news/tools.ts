// 资讯中心只读工具：让聊天智能体可直接查资讯、行情与个股信息。
// 所有工具均为只读，不写入用户数据；外部资讯内容由 news-service 统一校验/缓存。
import type { BuiltInTool, ToolRegistry } from '@yan-zhi/core';
import { NEWS_CATEGORIES, type NewsCategory } from '@yan-zhi/shared';
import {
  getNewsArticle,
  getNewsFeed,
  getNewsMarket,
  getNewsQuoteDetail,
  getQuoteListPage,
  getSectorSnapshot,
  searchQuotes,
} from '../services/news-service.js';

function toolOk(data: unknown): { content: Array<{ type: 'text'; text: string }>; isError: boolean } {
  return { content: [{ type: 'text', text: JSON.stringify(data) }], isError: false };
}

function toolError(message: string): { content: Array<{ type: 'text'; text: string }>; isError: boolean } {
  return { content: [{ type: 'text', text: message }], isError: true };
}

function isNewsCategory(value: unknown): value is NewsCategory {
  return typeof value === 'string' && NEWS_CATEGORIES.includes(value as NewsCategory);
}

class NewsGetFeedTool implements BuiltInTool {
  name = 'news_get_feed';
  description = '查询资讯中心内容流。适用：用户明确要求看新闻、热点、科技/财经/体育等资讯。可按分类查询并选择刷新缓存。';
  inputSchema = {
    type: 'object',
    properties: {
      category: { type: 'string', enum: [...NEWS_CATEGORIES], description: '资讯分类；缺省 top' },
      refresh: { type: 'boolean', description: '是否强制刷新外部资讯缓存，默认 false' },
    },
    required: [],
  };
  async execute(args: Record<string, unknown>) {
    try {
      const category = isNewsCategory(args.category) ? args.category : 'top';
      return toolOk(await getNewsFeed(category, args.refresh === true));
    } catch (error) {
      return toolError(error instanceof Error ? error.message : String(error));
    }
  }
}

class NewsGetArticleTool implements BuiltInTool {
  name = 'news_get_article';
  description = '读取资讯中心某篇文章正文。适用：用户提供资讯链接或要求展开某条资讯。';
  inputSchema = {
    type: 'object',
    properties: {
      url: { type: 'string', description: '资讯文章 URL' },
      refresh: { type: 'boolean', description: '是否强制刷新缓存，默认 false' },
    },
    required: ['url'],
  };
  async execute(args: Record<string, unknown>) {
    const url = String(args.url || '').trim();
    if (!url) return toolError('url 为必填项');
    try {
      return toolOk(await getNewsArticle(url, args.refresh === true));
    } catch (error) {
      return toolError(error instanceof Error ? error.message : String(error));
    }
  }
}

class NewsSearchQuotesTool implements BuiltInTool {
  name = 'news_search_quotes';
  description = '搜索资讯中心的股票/行情标的。适用：用户询问某公司、代码或标的的行情资讯。';
  inputSchema = {
    type: 'object',
    properties: { query: { type: 'string', description: '公司名、股票名或代码' } },
    required: ['query'],
  };
  async execute(args: Record<string, unknown>) {
    const query = String(args.query || '').trim();
    if (!query) return toolError('query 为必填项');
    try {
      return toolOk(await searchQuotes(query));
    } catch (error) {
      return toolError(error instanceof Error ? error.message : String(error));
    }
  }
}

class NewsGetQuoteTool implements BuiltInTool {
  name = 'news_get_quote';
  description = '读取资讯中心单个行情标的详情。适用：已知股票/加密货币代码，需要最新价格与行情摘要。';
  inputSchema = {
    type: 'object',
    properties: {
      code: { type: 'string', description: '行情代码' },
      refresh: { type: 'boolean', description: '是否强制刷新缓存，默认 false' },
    },
    required: ['code'],
  };
  async execute(args: Record<string, unknown>) {
    const code = String(args.code || '').trim();
    if (!code) return toolError('code 为必填项');
    try {
      return toolOk(await getNewsQuoteDetail(code, args.refresh === true));
    } catch (error) {
      return toolError(error instanceof Error ? error.message : String(error));
    }
  }
}

class NewsGetMarketTool implements BuiltInTool {
  name = 'news_get_market';
  description = '读取资讯中心市场总览。适用：用户询问大盘、市场概况或行情面板。';
  inputSchema = {
    type: 'object',
    properties: { refresh: { type: 'boolean', description: '是否强制刷新缓存，默认 false' } },
    required: [],
  };
  async execute(args: Record<string, unknown>) {
    try {
      return toolOk(await getNewsMarket(args.refresh === true));
    } catch (error) {
      return toolError(error instanceof Error ? error.message : String(error));
    }
  }
}

class NewsGetSectorTool implements BuiltInTool {
  name = 'news_get_sector';
  description = '读取资讯中心行业板块快照。适用：用户询问行业涨跌、板块热点或轮动。';
  inputSchema = {
    type: 'object',
    properties: { refresh: { type: 'boolean', description: '是否强制刷新缓存，默认 false' } },
    required: [],
  };
  async execute(args: Record<string, unknown>) {
    try {
      return toolOk(await getSectorSnapshot(args.refresh === true));
    } catch (error) {
      return toolError(error instanceof Error ? error.message : String(error));
    }
  }
}

class NewsListQuotesTool implements BuiltInTool {
  name = 'news_list_quotes';
  description = '分页浏览资讯中心行情标的列表。适用：用户要求查看某市场股票/标的清单。';
  inputSchema = {
    type: 'object',
    properties: {
      market: { type: 'string', enum: ['cn', 'hk', 'us', 'crypto'], description: '市场，默认 cn' },
      page: { type: 'number', description: '页码，默认 1' },
    },
    required: [],
  };
  async execute(args: Record<string, unknown>) {
    const raw = String(args.market || 'cn');
    const market = raw === 'hk' || raw === 'us' || raw === 'crypto' ? raw : 'cn';
    try {
      return toolOk(await getQuoteListPage(market, Number(args.page) || 1));
    } catch (error) {
      return toolError(error instanceof Error ? error.message : String(error));
    }
  }
}

export function registerNewsTools(registry: ToolRegistry): void {
  registry.register(new NewsGetFeedTool());
  registry.register(new NewsGetArticleTool());
  registry.register(new NewsSearchQuotesTool());
  registry.register(new NewsGetQuoteTool());
  registry.register(new NewsGetMarketTool());
  registry.register(new NewsGetSectorTool());
  registry.register(new NewsListQuotesTool());
}

export const NEWS_TOOL_NAMES = [
  'news_get_feed',
  'news_get_article',
  'news_search_quotes',
  'news_get_quote',
  'news_get_market',
  'news_get_sector',
  'news_list_quotes',
] as const;
