// 舆情服务回归：规则分类的置信度边界 + 表结构幂等 + 企业 CRUD 幂等 + K 线补绑/空数据保护。
// 注意：sentiment-service 顶层会拉起 SQLite（与 agens-platform.test.ts 同款），仅本仓库内可跑。
import { beforeEach, describe, it, expect, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const {
  searchQuotesMock, getNewsQuoteDetailMock, getNewsFeedMock, getSectorSnapshotMock, chatViaRowMock,
  searchStockWebContextMock, searchPolicyWebContextMock,
} = vi.hoisted(() => ({
  searchQuotesMock: vi.fn(),
  getNewsQuoteDetailMock: vi.fn(),
  getNewsFeedMock: vi.fn(),
  getSectorSnapshotMock: vi.fn(),
  chatViaRowMock: vi.fn(),
  searchStockWebContextMock: vi.fn(),
  searchPolicyWebContextMock: vi.fn(),
}));

vi.mock('../src/services/news-service.js', () => ({
  searchQuotes: searchQuotesMock,
  getNewsQuoteDetail: getNewsQuoteDetailMock,
  getNewsFeed: getNewsFeedMock,
  getSectorSnapshot: getSectorSnapshotMock,
}));
vi.mock('../src/services/llm-call.js', () => ({
  chatViaRow: chatViaRowMock,
}));
vi.mock('../src/services/stock-web-search.js', () => ({
  searchStockWebContext: searchStockWebContextMock,
  searchPolicyWebContext: searchPolicyWebContextMock,
}));

import { db } from '../src/db';
import {
  analyzeCompanyIntelligence,
  analyzeKlineTrend,
  classifyByRule,
  createCompany,
  getCompany,
  ingestSentimentNews,
  listCompanies,
  listKlineAnalyses,
  listKline,
  listSentimentNews,
  deleteCompany,
  migrateLegacyGuestSentimentToUser,
  sentimentCounts,
  syncKline,
} from '../src/services/sentiment-service';

beforeEach(() => {
  searchQuotesMock.mockReset();
  searchQuotesMock.mockResolvedValue([]);
  getNewsQuoteDetailMock.mockReset();
  getNewsQuoteDetailMock.mockRejectedValue(new Error('无效代码'));
  getNewsFeedMock.mockReset();
  getNewsFeedMock.mockResolvedValue({ items: [] });
  getSectorSnapshotMock.mockReset();
  getSectorSnapshotMock.mockResolvedValue({
    leaders: [{
      code: 'bk_test_up',
      name: '机器人',
      changePercent: 2.8,
      leader: '示例股份',
      leaderChangePercent: 6.2,
    }],
    laggards: [{
      code: 'bk_test_down',
      name: '传统制造',
      changePercent: -1.4,
      leader: '示例制造',
      leaderChangePercent: 1.1,
    }],
    updatedAt: Date.now(),
    source: '测试行业板块',
    stale: false,
  });
  chatViaRowMock.mockReset();
  chatViaRowMock.mockRejectedValue(new Error('无可用 LLM'));
  searchStockWebContextMock.mockReset();
  searchStockWebContextMock.mockResolvedValue({
    query: '宇树科技 688836',
    status: 'ok',
    results: [{
      title: '宇树科技最新业务进展',
      url: 'https://finance.eastmoney.com/a/test.html',
      snippet: '宇树科技发布最新业务进展。',
      source: '测试财经',
      publishedAt: '2026-12-17 10:00:00',
    }],
    fetchedAt: Date.now(),
  });
  searchPolicyWebContextMock.mockReset();
  searchPolicyWebContextMock.mockResolvedValue({
    query: '宇树科技 行业 政策 发文 site:gov.cn',
    status: 'ok',
    results: [{
      title: '工业和信息化部关于推动智能制造高质量发展的通知',
      url: 'https://www.miit.gov.cn/zwgk/zcwj/test.html',
      snippet: '提出加快智能工厂、工业互联网和关键装备升级。',
      source: 'miit.gov.cn',
      publishedAt: '2026-12-10',
      official: true,
    }],
    fetchedAt: Date.now(),
  });
});

describe('舆情 · 规则分类', () => {
  it('单一正向词 → 积极且高置信', () => {
    const r = classifyByRule('某公司中标大额项目', '');
    expect(r.sentiment).toBe('positive');
    expect(r.confident).toBe(true);
  });

  it('单一负向词 → 消极且高置信', () => {
    const r = classifyByRule('某公司被处罚款', '公司收到监管警示');
    expect(r.sentiment).toBe('negative');
    expect(r.confident).toBe(true);
  });

  it('多空词混合 → 置信度低，交 LLM 精判', () => {
    const r = classifyByRule('利好出尽股价大跌', '签约增长但遭遇减持');
    expect(r.confident).toBe(false);
  });

  it('无情感词 → 中性且高置信', () => {
    const r = classifyByRule('某公司发布公告', '常规信息披露');
    expect(r.sentiment).toBe('neutral');
    expect(r.confident).toBe(true);
  });
});

describe('舆情 · 企业档案 CRUD', () => {
  it('重名创建返回已有企业（幂等）', async () => {
    const a = await createCompany({ name: '__测试企业甲__' });
    const b = await createCompany({ name: '__测试企业甲__' });
    expect(b.id).toBe(a.id);
    expect(deleteCompany(a.id)).toBe(true);
  });

  it('无效股票代码创建应抛错', async () => {
    await expect(createCompany({ name: '__测试企业乙__', stockCode: 'zz999999' })).rejects.toThrow();
  });

  it('已有未绑定企业会按传入行情代码精确补绑', async () => {
    const name = `__补绑企业_${Date.now()}__`;
    const company = await createCompany({ name });
    getNewsQuoteDetailMock.mockResolvedValue({
      quote: { code: 'sh600233', name: '圆通速递' },
      kline: [],
    });
    try {
      const bound = await createCompany({ name, stockCode: 'sh600233' });
      expect(bound.id).toBe(company.id);
      expect(bound.stock_code).toBe('sh600233');
      expect(bound.is_listed).toBe(true);
    } finally {
      deleteCompany(company.id, 'guest');
    }
  });

  it('列表包含新建企业', async () => {
    const c = await createCompany({ name: '__测试企业丙__', aliases: ['测试丙'] });
    const names = listCompanies().map((x) => x.name);
    expect(names).toContain('__测试企业丙__');
    expect(deleteCompany(c.id)).toBe(true);
  });

  it('★ 关联计数 JOIN 两表同名列必须限定表名（回归：ambiguous column name: sentiment）', async () => {
    const c = await createCompany({ name: '__测试企业丁__' });
    // sentimentCounts(c.id) 走 sentiment_record × sentiment_news JOIN（两表都有 sentiment 列）。
    // 空表同样经过 SQL 解析 —— 旧写法（裸 SELECT sentiment）在这里直接抛 ambiguous column name，
    // 正是「添加企业」报错的根因。
    const counts = sentimentCounts(c.id);
    expect(counts).toEqual({ positive: 0, neutral: 0, negative: 0 });
    expect(deleteCompany(c.id)).toBe(true);
  });

  it('舆情情报全员共享读取，删除仍限创建者', async () => {
    const suffix = `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const alice = await createCompany({ name: `__共享企业甲_${suffix}__` }, 'tenant_alice');
    const bob = await createCompany({ name: `__共享企业乙_${suffix}__` }, 'tenant_bob');
    const newsId = `n_shared_${suffix}`;
    try {
      db.prepare(
        `INSERT INTO sentiment_news
           (id, url, title, summary, source, category, published_at, sentiment, score, method, companies_json, fetched_at)
         VALUES (?, ?, '共享舆情测试', '', '测试', 'finance', ?, 'negative', -1, 'rule', ?, ?)`,
      ).run(newsId, `https://example.com/shared-${suffix}`, Date.now(), JSON.stringify([bob.name]), Date.now());
      db.prepare(
        `INSERT INTO sentiment_record (id, company_id, news_id, sentiment, score, created_at)
         VALUES (?, ?, ?, 'negative', -1, ?)`,
      ).run(`sr_shared_${suffix}`, bob.id, newsId, Date.now());

      expect(alice.id).not.toBe(bob.id);
      expect(listCompanies('tenant_alice').some((item) => item.id === alice.id)).toBe(true);
      expect(listCompanies('tenant_alice').some((item) => item.id === bob.id)).toBe(true);
      expect(getCompany(bob.id, 'tenant_alice')?.id).toBe(bob.id);
      expect(listSentimentNews({ companyId: bob.id }, 'tenant_alice')[0]?.id).toBe(newsId);
      expect(sentimentCounts(bob.id, 'tenant_alice').negative).toBe(1);
      expect(deleteCompany(bob.id, 'tenant_alice')).toBe(false);
      expect(getCompany(bob.id, 'tenant_bob')?.id).toBe(bob.id);
    } finally {
      deleteCompany(alice.id, 'tenant_alice');
      deleteCompany(bob.id, 'tenant_bob');
      db.prepare('DELETE FROM sentiment_news WHERE id = ?').run(newsId);
    }
  });
});

describe('舆情 · guest 历史数据合并', () => {
  it('单用户升级后同名企业合并关联并迁移分析记录', async () => {
    const stamp = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const target = `u_sentiment_migrate_${stamp}`;
    const name = `__迁移企业_${stamp}__`;
    const newsId = `n_migrate_${stamp}`;
    const url = `https://example.com/migrate-${stamp}`;
    const analysisId = `sa_migrate_${stamp}`;
    db.prepare(
      `INSERT INTO user (id, username, password_hash, created_at) VALUES (?, ?, 'x', ?)`,
    ).run(target, target, Date.now());
    const guest = await createCompany({ name }, 'guest');
    const owned = { id: `co_migrate_${stamp}` };
    db.prepare(
      `INSERT INTO sentiment_company
         (id, user_id, name, aliases_json, stock_code, stock_name, is_listed, kline_synced_at, created_at)
       VALUES (?, ?, ?, '[]', NULL, NULL, 0, NULL, ?)`,
    ).run(owned.id, target, name, Date.now() + 1);
    try {
      db.prepare(
        `INSERT INTO sentiment_news
           (id, url, title, summary, source, category, published_at, sentiment, score, method, companies_json, fetched_at)
         VALUES (?, ?, '迁移测试资讯', '', '测试', 'finance', ?, 'negative', -1, 'rule', ?, ?)`,
      ).run(newsId, url, Date.now(), JSON.stringify([name]), Date.now());
      db.prepare(
        `INSERT INTO sentiment_record (id, company_id, news_id, sentiment, score, created_at)
         VALUES (?, ?, ?, 'negative', -1, ?)`,
      ).run(`sr_migrate_${stamp}`, guest.id, newsId, Date.now());
      db.prepare(
        `INSERT INTO sentiment_analysis
           (id, user_id, company_id, stock_code, as_of_date, bias, confidence, summary, source, result_json, generated_at)
         VALUES (?, 'guest', ?, NULL, '2026-12-17', 'neutral', 'low', '迁移分析', 'rules', '{}', ?)`,
      ).run(analysisId, guest.id, Date.now());

      const result = migrateLegacyGuestSentimentToUser(target);

      expect(result.mergedCompanies).toBeGreaterThanOrEqual(1);
      expect(result.movedAnalyses).toBeGreaterThanOrEqual(1);
      expect(listCompanies('guest').some((item) => item.id === guest.id)).toBe(false);
      expect(listCompanies(target).some((item) => item.id === owned.id)).toBe(true);
      const movedAnalysis = db.prepare(
        'SELECT company_id, user_id FROM sentiment_analysis WHERE id = ?',
      ).get(analysisId) as { company_id: string; user_id: string };
      expect(movedAnalysis).toEqual({ company_id: owned.id, user_id: target });
      const movedRecord = db.prepare(
        'SELECT company_id FROM sentiment_record WHERE news_id = ?',
      ).get(newsId) as { company_id: string };
      expect(movedRecord.company_id).toBe(owned.id);
      expect(listKlineAnalyses({ companyId: owned.id, userId: 'other_user' })).toHaveLength(1);
    } finally {
      deleteCompany(owned.id, target);
      deleteCompany(guest.id, 'guest');
      db.prepare('DELETE FROM sentiment_news WHERE id = ?').run(newsId);
      db.prepare('DELETE FROM user WHERE id = ?').run(target);
    }
  });
});

describe('舆情 · K 线补绑与空数据保护', () => {
  it('行情源返回 0 根 K 线时必须报错，且不写入同步时间', async () => {
    getNewsQuoteDetailMock.mockResolvedValue({
      quote: { code: 'sh688836', name: '宇树科技-W' },
      kline: [],
    });
    const company = await createCompany({ name: '__测试空K线__', stockCode: 'sh688836' });
    try {
      await expect(syncKline(company.id)).rejects.toThrow('行情源未返回 K 线数据');
      expect(getCompany(company.id)?.kline_synced_at).toBeNull();
      expect(listKline(company.id)).toEqual([]);
    } finally {
      deleteCompany(company.id);
    }
  });

  it('旧企业档案未绑定行情代码时，采集会自动补绑并落库 K 线', async () => {
    const company = await createCompany({ name: '宇树科技' });
    expect(company.is_listed).toBe(false);
    expect(company.stock_code).toBeNull();

    searchQuotesMock.mockResolvedValue([
      { code: 'sh688836', name: '宇树科技-W', market: '科创板' },
    ]);
    getNewsQuoteDetailMock.mockResolvedValue({
      quote: { code: 'sh688836', name: '宇树科技-W' },
      kline: [
        { date: '2026-12-16', open: 728, close: 762.3, high: 788, low: 725, volume: 4787744 },
        { date: '2026-12-17', open: 759.37, close: 748, high: 779.98, low: 743.8, volume: 3857846 },
      ],
    });

    try {
      const summary = await ingestSentimentNews({ companyIds: [company.id], forceKline: true });
      const bound = getCompany(company.id);
      expect(summary.klineSynced).toBe(1);
      expect(bound?.is_listed).toBe(true);
      expect(bound?.stock_code).toBe('sh688836');
      expect(bound?.stock_name).toBe('宇树科技-W');
      expect(bound?.kline_synced_at).toBeTypeOf('number');
      expect(listKline(company.id)).toHaveLength(2);
    } finally {
      deleteCompany(company.id);
    }
  });

  it('规则高置信新闻也会触发企业抽取，并自动绑定上市公司、关联舆情和 K 线', async () => {
    const now = Date.now();
    db.prepare(
      `INSERT INTO user (id, username, password_hash, created_at) VALUES ('u_sentiment_test', 'sentiment_test', 'x', ?)`,
    ).run(now);
    for (const [pid, name, offset] of [
      ['p_sentiment_newapi', 'new-api', 3],
      ['p_sentiment_agnes', 'agnes', 2],
      ['p_sentiment_xunfei', '讯飞星辰 MaaS', 1],
    ] as const) {
      db.prepare(
        `INSERT INTO platform (id, user_id, name, protocol, api_url, llm_enabled, created_at)
         VALUES (?, 'u_sentiment_test', ?, 'openai', 'https://example.com', 1, ?)`,
      ).run(pid, name, now - offset);
    }
    db.prepare(
      `INSERT INTO model (id, platform_id, user_id, model_id, type, enabled, visible, is_default, created_at)
       VALUES ('m_sentiment_newapi', 'p_sentiment_newapi', 'u_sentiment_test', 'new-api-model', 'llm', 1, 1, 1, ?)`,
    ).run(now);
    db.prepare(
      `INSERT INTO model (id, platform_id, user_id, model_id, type, enabled, visible, is_default, created_at)
       VALUES ('m_sentiment_agnes', 'p_sentiment_agnes', 'u_sentiment_test', 'agnes-model', 'llm', 1, 1, 0, ?)`,
    ).run(now);
    db.prepare(
      `INSERT INTO model (id, platform_id, user_id, model_id, type, enabled, visible, is_default, created_at)
       VALUES ('m_sentiment_xunfei', 'p_sentiment_xunfei', 'u_sentiment_test', 'spark-model', 'llm', 1, 1, 0, ?)`,
    ).run(now);

    const articleUrl = 'https://www.ithome.com/test/xiaomi-sentiment';
    getNewsFeedMock.mockResolvedValue({
      items: [{
        url: articleUrl,
        title: '小米 REDMI Note 18 新配色亮相',
        summary: '小米今日公布新机外观。',
        source: 'IT之家',
        category: 'tech',
        publishedAt: now,
      }],
    });
    let calledModelId = '';
    chatViaRowMock.mockImplementation(async (model: any) => {
      calledModelId = model.id;
      return {
        content: JSON.stringify([{
          index: 0,
          sentiment: 'neutral',
          score: 0,
          companies: [{ name: '小米集团' }],
        }]),
      };
    });
    searchQuotesMock.mockResolvedValue([
      { code: 'hk01810', name: '小米集团-W', market: '港股' },
    ]);
    getNewsQuoteDetailMock.mockResolvedValue({
      quote: { code: 'hk01810', name: '小米集团-W' },
      kline: [{ date: '2026-12-17', open: 24.4, close: 24.18, high: 24.62, low: 24.16, volume: 79591483 }],
    });

    let companyId = '';
    try {
      const summary = await ingestSentimentNews({ userId: 'u_sentiment_test' });
      const company = listCompanies('u_sentiment_test').find((item) => item.name === '小米集团');
      expect(company).toBeTruthy();
      companyId = company!.id;
      expect(summary.newNews).toBe(1);
      expect(summary.klineSynced).toBe(1);
      expect(company?.stock_code).toBe('hk01810');
      expect(company?.is_listed).toBe(true);
      expect(listKline(company!.id, 'u_sentiment_test')).toHaveLength(1);
      expect(listSentimentNews({ companyId: company!.id }, 'u_sentiment_test')[0]?.url).toBe(articleUrl);
      expect(calledModelId).toBe('m_sentiment_agnes');
    } finally {
      if (companyId) deleteCompany(companyId, 'u_sentiment_test');
      db.prepare('DELETE FROM sentiment_news WHERE url = ?').run(articleUrl);
      db.prepare("DELETE FROM model WHERE id LIKE 'm_sentiment_%'").run();
      db.prepare("DELETE FROM platform WHERE id LIKE 'p_sentiment_%'").run();
      db.prepare("DELETE FROM user WHERE id = 'u_sentiment_test'").run();
    }
  });

  it('K 线智能分析：模型不可用时降级规则研判，返回下一交易日参考与免责声明', async () => {
    const kline = Array.from({ length: 25 }, (_, index) => ({
      date: new Date(Date.UTC(2026, 10, 1 + index)).toISOString().slice(0, 10),
      open: 100 + index,
      high: 102 + index,
      low: 99 + index,
      close: 101 + index,
      volume: 1000 + index * 100,
    }));
    getNewsQuoteDetailMock.mockResolvedValue({
      quote: { code: 'sh688836', name: '宇树科技-W' },
      kline,
    });
    const company = await createCompany({ name: '__分析降级回归__', stockCode: 'sh688836' });
    try {
      await syncKline(company.id);
      const result = await analyzeKlineTrend(company.id);
      expect(result.companyId).toBe(company.id);
      expect(result.source).toBe('rules');
      expect(result.bias).toBe('bullish');
      expect(result.technical.barCount).toBe(25);
      expect(result.horizon).toBe('next_trading_day');
      expect(result.summary).toContain('下一交易日');
      expect(result.webSearch.status).toBe('ok');
      expect(result.webSearch.results[0].url).toContain('finance.eastmoney.com');
      expect(result.risks.length).toBeGreaterThanOrEqual(2);
      expect(result.disclaimer).toContain('仅供参考');
      expect(result.disclaimer).toContain('不构成任何投资建议');
      const saved = listKlineAnalyses({ companyId: company.id });
      expect(saved).toHaveLength(1);
      expect(saved[0].recordId).toContain('sa_');
      expect(saved[0].summary).toBe(result.summary);
    } finally {
      deleteCompany(company.id);
      db.prepare('DELETE FROM sentiment_analysis WHERE company_id = ?').run(company.id);
    }
  });

  it('K 线智能分析：没有已落库 K 线时拒绝生成', async () => {
    getNewsQuoteDetailMock.mockResolvedValue({
      quote: { code: 'sh688836', name: '宇树科技-W' },
      kline: [],
    });
    const company = await createCompany({ name: '__分析空K线__', stockCode: 'sh688836' });
    try {
      await expect(analyzeKlineTrend(company.id)).rejects.toThrow('暂无 K 线数据');
    } finally {
      deleteCompany(company.id);
    }
  });

  it('企业综合研判：未上市企业无 K 线也能生成大方向、行业与政策解读', async () => {
    const company = await createCompany({ name: '__未上市综合研判__' });
    try {
      const result = await analyzeCompanyIntelligence(company.id);
      expect(result.technical).toBeNull();
      expect(result.horizon).toBe('strategic');
      expect(result.source).toBe('rules');
      expect(result.intelligence.majorDirection.summary).toContain('未上市综合研判');
      expect(result.intelligence.industry.summary).toContain('行业');
      expect(result.intelligence.policy.status).toBe('found');
      expect(result.intelligence.policy.documents[0].isOfficial).toBe(true);
      expect(result.intelligence.policy.documents[0].sourceUrl).toContain('miit.gov.cn');
      expect(result.intelligence.industry.marketSignals.join(' ')).toContain('机器人');
      expect(result.intelligence.industry.marketSignals.join(' ')).toContain('不代表该公司所属行业');
      expect(result.summary).not.toContain('下一交易日');
    } finally {
      deleteCompany(company.id);
      db.prepare('DELETE FROM sentiment_analysis WHERE company_id = ?').run(company.id);
    }
  });

  it('K 线智能分析：首个平台失败时切换下一个平台，成功后返回 LLM 结果', async () => {
    const now = Date.now();
    db.prepare(
      `INSERT INTO user (id, username, password_hash, created_at) VALUES ('u_analysis_fallback', 'analysis_fallback', 'x', ?)`,
    ).run(now);
    for (const [pid, name, apiUrl, createdAt] of [
      ['agens-analysis-fallback', 'agnes-analysis-fallback', 'https://unreachable.invalid', now - 10],
      ['p_analysis_xunfei', '讯飞智能分析测试', 'https://example.com', now - 5],
    ] as const) {
      db.prepare(
        `INSERT INTO platform (id, user_id, name, protocol, api_url, llm_enabled, created_at)
         VALUES (?, 'u_analysis_fallback', ?, 'openai', ?, 1, ?)`,
      ).run(pid, name, apiUrl, createdAt);
    }
    db.prepare(
      `INSERT INTO model (id, platform_id, user_id, model_id, type, enabled, visible, is_default, created_at)
       VALUES ('m_analysis_agnes', 'agens-analysis-fallback', 'u_analysis_fallback', 'agnes-fail', 'llm', 1, 1, 1, ?)`,
    ).run(now);
    db.prepare(
      `INSERT INTO model (id, platform_id, user_id, model_id, type, enabled, visible, is_default, created_at)
       VALUES ('m_analysis_xunfei', 'p_analysis_xunfei', 'u_analysis_fallback', 'spark-analysis-ok', 'llm', 1, 1, 0, ?)`,
    ).run(now);

    const kline = Array.from({ length: 25 }, (_, index) => ({
      date: new Date(Date.UTC(2026, 10, 1 + index)).toISOString().slice(0, 10),
      open: 100 + index,
      high: 102 + index,
      low: 99 + index,
      close: 101 + index,
      volume: 1000 + index * 100,
    }));
    getNewsQuoteDetailMock.mockResolvedValue({
      quote: { code: 'sh688836', name: '宇树科技-W' },
      kline,
    });
    const company = await createCompany({ name: '__分析模型降级__', stockCode: 'sh688836' }, 'u_analysis_fallback');
    chatViaRowMock.mockImplementation(async (model: any) => {
      if (model.model_id === 'agnes-fail') throw new Error('fetch failed');
      return {
        content: JSON.stringify({
          bias: 'neutral',
          confidence: 'medium',
          summary: '多空信号交织，下一交易日可能以震荡整理为主，需观察量能变化。',
          reasons: ['均线结构偏强但量能回落'],
          risks: ['若跌破 MA20 则当前判断失效'],
        }),
      };
    });
    try {
      await syncKline(company.id, 'u_analysis_fallback');
      const result = await analyzeKlineTrend(company.id, 'u_analysis_fallback');
      expect(chatViaRowMock).toHaveBeenCalledTimes(2);
      const secondPrompt = (chatViaRowMock.mock.calls[1] as any[])[1][1].content as string;
      expect(secondPrompt).toContain('联网检索结果');
      expect(secondPrompt).toContain('https://finance.eastmoney.com/a/test.html');
      expect(result.source).toBe('llm');
      expect(result.bias).toBe('neutral');
      expect(result.summary).toContain('震荡整理');
    } finally {
      deleteCompany(company.id, 'u_analysis_fallback');
      db.prepare('DELETE FROM sentiment_analysis WHERE company_id = ?').run(company.id);
      db.prepare("DELETE FROM model WHERE id LIKE 'm_analysis_%'").run();
      db.prepare("DELETE FROM platform WHERE id IN ('agens-analysis-fallback','p_analysis_xunfei')").run();
      db.prepare("DELETE FROM user WHERE id = 'u_analysis_fallback'").run();
    }
  });
});

describe('舆情 · SQL 列/值数一致（防「13 values for 12 columns」整条采集崩）', () => {
  const src = fs.readFileSync(path.resolve(__dirname, '../src/services/sentiment-service.ts'), 'utf8');
  // 取每个 INSERT INTO <table> ( ... ) VALUES ( ... ) 的列段与值段，按顶层逗号计数
  const insertRe = /INSERT\s+INTO\s+(\w+)\s*\(([^)]*)\)\s*VALUES\s*\(([^)]*)\)/gi;
  let m: RegExpExecArray | null;
  let checked = 0;
  while ((m = insertRe.exec(src))) {
    const table = m[1];
    const cols = m[2].split(',').map((s) => s.trim()).filter(Boolean).length;
    const vals = m[3].split(',').map((s) => s.trim()).filter(Boolean).length;
    it(`${table}：列数(${cols}) == 值数(${vals})`, () => {
      expect(vals).toBe(cols);
    });
    checked += 1;
  }
  it('至少校验到 sentiment_news 等插入语句', () => {
    expect(checked).toBeGreaterThanOrEqual(4);
  });

  it('LLM 自动抽取企业不得依赖 sentiment_company(name) 唯一约束', () => {
    // 线上历史库由旧版 CREATE TABLE 建出，name 只有索引语义没有 UNIQUE；
    // ON CONFLICT(name) 会让整轮定时采集在写库阶段失败。
    const executable = src
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/\/\/.*$/gm, '');
    expect(executable).not.toMatch(/ON\s+CONFLICT\s*\(\s*name\s*\)/i);
  });
});
