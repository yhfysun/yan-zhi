// 舆情服务：资讯入库 + 情感分类（规则粗筛 + LLM 精判） + 企业档案关联 + 上市公司 K 线快照落库。
// 数据面四张表：sentiment_company / sentiment_news / sentiment_record / sentiment_kline。
// 分类与抽取复用统一 LLM 出口 chatViaRow（llm-call.ts），不新增 provider 配置。
import { createHash } from 'node:crypto';
import { db } from '../db.js';
import { createLogger } from './logger.js';
import { chatViaRow, type PlatformModelRow } from './llm-call.js';
import { getNewsFeed, getNewsQuoteDetail } from './news-service.js';

const logger = createLogger('sentiment');

export type SentimentLabel = 'positive' | 'neutral' | 'negative';

let tablesReady = false;

function ensureTables(): void {
  if (tablesReady) return;
  db.exec(`
    CREATE TABLE IF NOT EXISTS sentiment_company (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      aliases_json TEXT NOT NULL DEFAULT '[]',
      stock_code TEXT,
      stock_name TEXT,
      is_listed INTEGER NOT NULL DEFAULT 0,
      kline_synced_at INTEGER,
      created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS sentiment_news (
      id TEXT PRIMARY KEY,
      url TEXT NOT NULL UNIQUE,
      title TEXT NOT NULL,
      summary TEXT NOT NULL DEFAULT '',
      source TEXT NOT NULL DEFAULT '',
      category TEXT NOT NULL DEFAULT '',
      published_at INTEGER NOT NULL,
      sentiment TEXT NOT NULL DEFAULT 'neutral',
      score REAL NOT NULL DEFAULT 0,
      method TEXT NOT NULL DEFAULT 'rule',
      companies_json TEXT NOT NULL DEFAULT '[]',
      processed INTEGER NOT NULL DEFAULT 0,
      fetched_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_sentiment_news_published ON sentiment_news(published_at DESC);
    CREATE TABLE IF NOT EXISTS sentiment_record (
      id TEXT PRIMARY KEY,
      company_id TEXT NOT NULL,
      news_id TEXT NOT NULL,
      sentiment TEXT NOT NULL,
      score REAL,
      created_at INTEGER NOT NULL,
      UNIQUE(company_id, news_id)
    );
    CREATE TABLE IF NOT EXISTS sentiment_kline (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id TEXT NOT NULL,
      date TEXT NOT NULL,
      open REAL,
      high REAL,
      low REAL,
      close REAL,
      volume REAL,
      updated_at INTEGER NOT NULL,
      UNIQUE(company_id, date)
    );
  `);
  tablesReady = true;
}

function hashUrl(url: string): string {
  return createHash('sha1').update(url).digest('hex').slice(0, 24);
}

// ---------- 情感分类：规则粗筛 ----------

const POSITIVE_WORDS = [
  '利好', '上涨', '大涨', '涨停', '暴涨', '新高', '增长', '超预期', '扭亏', '盈利', '回购', '分红',
  '中标', '签约', '获批', '通过', '扩产', '投资', '合作', '突破', '创新高', '增持', '上调评级', '业绩预增',
  '跃升', '强势', '翻红', '领涨', '复苏', '回暖', '升级', '落地', '营收增长', '净利润增长', '全景',
];
const NEGATIVE_WORDS = [
  '利空', '下跌', '大跌', '跌停', '暴跌', '新低', '下滑', '亏损', '预亏', '退市', '处罚', '罚款',
  '调查', '违规', '违约', '诉讼', '减持', '解禁', '下调评级', '业绩预减', '裁员', '停产', '召回',
  '警示', '风险', '爆雷', '债务', '破产', '失败', '遇冷', '下挫', '翻绿', '领跌', '疲软', '担忧',
  '收紧', '削减', '回落', '收跌', '收挫', '受阻',
];

export interface RuleResult {
  sentiment: SentimentLabel;
  score: number;
  confident: boolean;
}

export function classifyByRule(title: string, summary: string): RuleResult {
  const text = `${title} ${summary}`;
  let pos = 0;
  let neg = 0;
  for (const word of POSITIVE_WORDS) if (text.includes(word)) pos += 1;
  for (const word of NEGATIVE_WORDS) if (text.includes(word)) neg += 1;
  const score = pos - neg;
  if (score > 0 && neg === 0) return { sentiment: 'positive', score, confident: true };
  if (score < 0 && pos === 0) return { sentiment: 'negative', score, confident: true };
  if (score === 0 && pos === 0 && neg === 0) return { sentiment: 'neutral', score: 0, confident: true };
  // 多空词混合，置信度低，交给 LLM 精判
  return { sentiment: 'neutral', score, confident: false };
}

// ---------- LLM：模型查找与批量精判 ----------

function findModelRow(): PlatformModelRow | null {
  return (
    db.prepare(
      `SELECT m.id, m.model_id, p.id AS pid, p.api_url, p.api_key_enc, p.protocol, p.headers_json
       FROM model m JOIN platform p ON p.id = m.platform_id
       WHERE m.enabled = 1 AND m.type = 'llm' AND m.visible = 1 AND p.llm_enabled = 1
       ORDER BY CASE WHEN m.is_default = 1 THEN 0 ELSE 1 END, m.created_at ASC
       LIMIT 1`,
    ).get() || null
  );
}

interface LlmVerdict {
  index: number;
  sentiment: SentimentLabel;
  score: number;
  companies: Array<{ name: string; stock_code?: string }>;
}

/** 批量精判：一次调用处理一批新闻，输出情感 + 涉及企业（含股票代码可选）。 */
export async function llmClassifyBatch(
  items: Array<{ title: string; summary: string }>,
): Promise<LlmVerdict[]> {
  if (!items.length) return [];
  const model = findModelRow();
  if (!model) {
    logger.warn('无可用 LLM 模型，跳过精判（保留规则结果）');
    return [];
  }
  const listing = items
    .map((item, i) => `${i}. 标题：${item.title}\n   摘要：${item.summary.slice(0, 200)}`)
    .join('\n');
  const prompt = `对以下财经新闻逐条分析。输出严格的 JSON 数组，不要多余文字：
[{"index":条目序号,"sentiment":"positive|neutral|negative","score":整数(-2到2),"companies":[{"name":"企业全名或常用名","stock_code":"A股/港股代码如 sh600519、hk00700，非上市公司或不确定则省略"}]}]
companies 只列新闻明确提及的企业（最多3家）；无法判断企业则给空数组。

${listing}`;
  try {
    const { content } = await chatViaRow(model, [{ role: 'user', content: prompt }], { maxTokens: 4000 });
    const match = content.match(/\[[\s\S]*\]/);
    if (!match) return [];
    const parsed = JSON.parse(match[0]) as LlmVerdict[];
    const valid = new Set(['positive', 'neutral', 'negative']);
    return parsed.filter((v) => valid.has(v.sentiment) && Number.isInteger(v.index));
  } catch (error) {
    logger.warn(`LLM 精判失败：${error instanceof Error ? error.message : String(error)}`);
    return [];
  }
}

// ---------- 企业档案 ----------

export interface CompanyRow {
  id: string;
  name: string;
  aliases: string[];
  stock_code: string | null;
  stock_name: string | null;
  is_listed: boolean;
  kline_synced_at: number | null;
  created_at: number;
}

function rowToCompany(row: any): CompanyRow {
  return {
    id: row.id,
    name: row.name,
    aliases: JSON.parse(row.aliases_json || '[]'),
    stock_code: row.stock_code || null,
    stock_name: row.stock_name || null,
    is_listed: !!row.is_listed,
    kline_synced_at: row.kline_synced_at || null,
    created_at: row.created_at,
  };
}

function newId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

export function listCompanies(): CompanyRow[] {
  ensureTables();
  return (db.prepare('SELECT * FROM sentiment_company ORDER BY created_at DESC').all() as any[]).map(rowToCompany);
}

export function getCompany(id: string): CompanyRow | null {
  ensureTables();
  const row = db.prepare('SELECT * FROM sentiment_company WHERE id = ?').get(id) as any;
  return row ? rowToCompany(row) : null;
}

export async function createCompany(input: { name: string; aliases?: string[]; stockCode?: string }): Promise<CompanyRow> {
  ensureTables();
  const name = String(input.name || '').trim();
  if (!name || name.length > 60) throw new Error('企业名称不能为空且不超过 60 字');
  const existing = db.prepare('SELECT * FROM sentiment_company WHERE name = ?').get(name) as any;
  if (existing) return rowToCompany(existing);

  let isListed = 0;
  let stockCode: string | null = null;
  let stockName: string | null = null;
  if (input.stockCode?.trim()) {
    try {
      const detail = await getNewsQuoteDetail(input.stockCode.trim());
      stockCode = detail.quote.code;
      stockName = detail.quote.name;
      isListed = 1;
    } catch (error) {
      throw new Error(`股票代码无效：${error instanceof Error ? error.message : String(error)}`);
    }
  }
  const company: CompanyRow = {
    id: newId('co'),
    name,
    aliases: (input.aliases || []).map((a) => a.trim()).filter(Boolean).slice(0, 10),
    stock_code: stockCode,
    stock_name: stockName,
    is_listed: !!isListed,
    kline_synced_at: null,
    created_at: Date.now(),
  };
  db.prepare(
    `INSERT INTO sentiment_company (id, name, aliases_json, stock_code, stock_name, is_listed, kline_synced_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(company.id, company.name, JSON.stringify(company.aliases), company.stock_code, company.stock_name, isListed, null, company.created_at);
  if (isListed && stockCode) await syncKline(company.id);
  return company;
}

export function deleteCompany(id: string): boolean {
  ensureTables();
  const info = db.prepare('DELETE FROM sentiment_company WHERE id = ?').run(id);
  db.prepare('DELETE FROM sentiment_record WHERE company_id = ?').run(id);
  db.prepare('DELETE FROM sentiment_kline WHERE company_id = ?').run(id);
  return info.changes > 0;
}

// ---------- K 线快照 ----------

export async function syncKline(companyId: string): Promise<number> {
  ensureTables();
  const company = getCompany(companyId);
  if (!company?.stock_code || !company.is_listed) throw new Error('该公司未绑定有效股票代码');
  const detail = await getNewsQuoteDetail(company.stock_code, true);
  const now = Date.now();
  const insert = db.prepare(
    `INSERT INTO sentiment_kline (company_id, date, open, high, low, close, volume, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(company_id, date) DO UPDATE SET open=excluded.open, high=excluded.high,
       low=excluded.low, close=excluded.close, volume=excluded.volume, updated_at=excluded.updated_at`,
  );
  const tx = db.transaction(() => {
    for (const bar of detail.kline) {
      insert.run(companyId, bar.date, bar.open, bar.high, bar.low, bar.close, bar.volume, now);
    }
    db.prepare('UPDATE sentiment_company SET kline_synced_at = ?, stock_name = ? WHERE id = ?')
      .run(now, detail.quote.name, companyId);
  });
  tx();
  return detail.kline.length;
}

export function listKline(companyId: string): Array<{ date: string; open: number; high: number; low: number; close: number; volume: number }> {
  ensureTables();
  return db.prepare(
    'SELECT date, open, high, low, close, volume FROM sentiment_kline WHERE company_id = ? ORDER BY date ASC',
  ).all(companyId) as any[];
}

// ---------- 新闻入库 + 关联 ----------

export interface IngestSummary {
  scanned: number;
  newNews: number;
  llmCalls: number;
  records: number;
  klineSynced: number;
}

function matchCompanies(text: string): CompanyRow[] {
  const companies = listCompanies();
  return companies.filter((c) => {
    const names = [c.name, ...c.aliases];
    return names.some((n) => n.length >= 2 && text.includes(n));
  });
}

function linkRecord(companyId: string, newsId: string, sentiment: SentimentLabel, score: number): boolean {
  const info = db.prepare(
    `INSERT INTO sentiment_record (id, company_id, news_id, sentiment, score, created_at)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(company_id, news_id) DO NOTHING`,
  ).run(newId('sr'), companyId, newsId, sentiment, score, Date.now());
  return info.changes > 0;
}

/**
 * 舆情采集流水线：拉取财经 RSS → 未入库的做规则分类 → 低置信的批量 LLM 精判（顺带抽取企业）
 * → 命中企业档案的生成舆情记录 → 上市公司增量同步 K 线。
 */
export async function ingestSentimentNews(): Promise<IngestSummary> {
  ensureTables();
  const summary: IngestSummary = { scanned: 0, newNews: 0, llmCalls: 0, records: 0, klineSynced: 0 };
  const feed = await getNewsFeed('finance');
  const pending: Array<{ id: string; title: string; summary: string }> = [];

  for (const item of feed.items) {
    summary.scanned += 1;
    const id = hashUrl(item.url);
    const inserted = db.prepare(
      `INSERT INTO sentiment_news (id, url, title, summary, source, category, published_at, sentiment, score, method, companies_json, fetched_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'neutral', 0, 'rule', '[]', ?)
       ON CONFLICT(url) DO NOTHING`,
    ).run(id, item.url, item.title, item.summary, item.source, item.category, item.publishedAt, Date.now());
    if (!inserted.changes) continue;
    summary.newNews += 1;

    const rule = classifyByRule(item.title, item.summary);
    if (rule.confident) {
      db.prepare('UPDATE sentiment_news SET sentiment = ?, score = ?, method = ? WHERE id = ?')
        .run(rule.sentiment, rule.score, 'rule', id);
    } else {
      pending.push({ id, title: item.title, summary: item.summary });
    }
  }

  // LLM 精判 + 企业抽取（每批 10 条）
  const BATCH = 10;
  for (let i = 0; i < pending.length; i += BATCH) {
    const batch = pending.slice(i, i + BATCH);
    summary.llmCalls += 1;
    const verdicts = await llmClassifyBatch(batch);
    const verdictById = new Map(verdicts.map((v) => [v.index, v]));
    for (const item of batch) {
      const verdict = verdictById.get(Number(batch.indexOf(item)));
      if (verdict) {
        db.prepare('UPDATE sentiment_news SET sentiment = ?, score = ?, method = ? WHERE id = ?')
          .run(verdict.sentiment, verdict.score, 'llm', item.id);
        for (const extracted of verdict.companies.slice(0, 3)) {
          const name = String(extracted.name || '').trim();
          if (name.length < 2 || name.length > 60) continue;
          db.prepare(
            `INSERT INTO sentiment_company (id, name, aliases_json, stock_code, stock_name, is_listed, kline_synced_at, created_at)
             VALUES (?, ?, '[]', ?, NULL, ?, NULL, ?)
             ON CONFLICT(name) DO NOTHING`,
          ).run(newId('co'), name, extracted.stock_code || null, extracted.stock_code ? 1 : 0, Date.now());
        }
      }
    }
  }

  // 企业关联 + K 线同步（只处理本轮新入库/未关联过的新闻，processed=1 后幂等跳过）
  const newsRows = db.prepare(
    `SELECT id, title, summary, sentiment, score FROM sentiment_news
     WHERE processed = 0 ORDER BY published_at DESC LIMIT 200`,
  ).all() as any[];
  for (const row of newsRows) {
    const text = `${row.title} ${row.summary}`;
    const companies = matchCompanies(text);
    db.prepare('UPDATE sentiment_news SET companies_json = ?, processed = 1 WHERE id = ?')
      .run(JSON.stringify(companies.map((c) => c.name)), row.id);
    if (!companies.length) continue;
    for (const company of companies) {
      if (linkRecord(company.id, row.id, row.sentiment, row.score)) summary.records += 1;
      if (company.is_listed && company.stock_code) {
        const synced = company.kline_synced_at || 0;
        // K 线增量：距上次同步超过 4 小时才重拉
        if (Date.now() - synced > 4 * 60 * 60_000) {
          try {
            await syncKline(company.id);
            summary.klineSynced += 1;
          } catch (error) {
            logger.warn(`K线同步失败 ${company.name}: ${error instanceof Error ? error.message : String(error)}`);
          }
        }
      }
    }
  }
  return summary;
}

// ---------- 查询 ----------

export interface SentimentNewsRow {
  id: string;
  url: string;
  title: string;
  summary: string;
  source: string;
  category: string;
  published_at: number;
  sentiment: SentimentLabel;
  score: number;
  method: string;
  companies: string[];
}

function toNewsRow(row: any): SentimentNewsRow {
  return { ...row, companies: JSON.parse(row.companies_json || '[]'), companies_json: undefined };
}

export function listSentimentNews(opts: { companyId?: string; sentiment?: SentimentLabel; limit?: number; offset?: number } = {}): SentimentNewsRow[] {
  ensureTables();
  const limit = Math.min(Math.max(opts.limit ?? 50, 1), 200);
  const offset = Math.max(opts.offset ?? 0, 0);
  if (opts.companyId) {
    const rows = db.prepare(
      `SELECT n.* FROM sentiment_news n
       JOIN sentiment_record r ON r.news_id = n.id
       WHERE r.company_id = ? ${opts.sentiment ? 'AND n.sentiment = ?' : ''}
       ORDER BY n.published_at DESC LIMIT ? OFFSET ?`,
    ).all(...(opts.sentiment ? [opts.companyId, opts.sentiment, limit, offset] : [opts.companyId, limit, offset])) as any[];
    return rows.map(toNewsRow);
  }
  const rows = db.prepare(
    `SELECT * FROM sentiment_news ${opts.sentiment ? 'WHERE sentiment = ?' : ''} ORDER BY published_at DESC LIMIT ? OFFSET ?`,
  ).all(...(opts.sentiment ? [opts.sentiment, limit, offset] : [limit, offset])) as any[];
  return rows.map(toNewsRow);
}

export interface TrendPoint {
  date: string;
  positive: number;
  neutral: number;
  negative: number;
}

export function sentimentTrend(companyId?: string, days = 30): TrendPoint[] {
  ensureTables();
  const since = Date.now() - days * 24 * 60 * 60_000;
  const where = companyId ? 'WHERE n.published_at >= ? AND r.company_id = ?' : 'WHERE n.published_at >= ?';
  const params = companyId ? [since, companyId] : [since];
  const rows = db.prepare(
    `SELECT date(n.published_at / 1000, 'unixepoch', 'localtime') AS day, n.sentiment, COUNT(*) AS cnt
     FROM sentiment_news n
     ${companyId ? 'JOIN sentiment_record r ON r.news_id = n.id' : ''}
     ${where}
     GROUP BY day, n.sentiment ORDER BY day`,
  ).all(...params) as any[];
  const map = new Map<string, TrendPoint>();
  for (const row of rows) {
    const point = map.get(row.day) || { date: row.day, positive: 0, neutral: 0, negative: 0 };
    point[row.sentiment as SentimentLabel] = row.cnt;
    map.set(row.day, point);
  }
  return [...map.values()];
}

export function sentimentCounts(companyId?: string): Record<SentimentLabel, number> {
  ensureTables();
  const base: Record<SentimentLabel, number> = { positive: 0, neutral: 0, negative: 0 };
  if (companyId) {
    const row = db.prepare(
      // ★ n. 必须限定：sentiment_record 与 sentiment_news 都有 sentiment 列，
      //   裸写 SELECT sentiment 报 ambiguous column name（2026-12-15 添加企业实报）。
      `SELECT n.sentiment, COUNT(*) AS cnt FROM sentiment_record r
       JOIN sentiment_news n ON n.id = r.news_id WHERE r.company_id = ? GROUP BY n.sentiment`,
    ).all(companyId) as any[];
    for (const r of row) base[r.sentiment as SentimentLabel] = r.cnt;
    return base;
  }
  const rows = db.prepare('SELECT sentiment, COUNT(*) AS cnt FROM sentiment_news GROUP BY sentiment').all() as any[];
  for (const r of rows) base[r.sentiment as SentimentLabel] = r.cnt;
  return base;
}

// ---------- 定时自动采集（每小时 + 启动后 30 秒首跑） ----------

let ingestTimer: ReturnType<typeof setInterval> | null = null;
let ingestStartupTimer: ReturnType<typeof setTimeout> | null = null;
let ingestRunning = false;

export const SENTIMENT_INGEST_INTERVAL_MS = 60 * 60_000;

async function scheduledIngest(): Promise<void> {
  if (ingestRunning) return;
  ingestRunning = true;
  try {
    const summary = await ingestSentimentNews();
    if (summary.newNews || summary.records) {
      logger.info(`[sentiment] 定时采集完成: 扫描${summary.scanned} 新增${summary.newNews} LLM${summary.llmCalls}次 关联${summary.records}条 K线${summary.klineSynced}家`);
    }
  } catch (error) {
    logger.warn(`[sentiment] 定时采集失败: ${error instanceof Error ? error.message : String(error)}`);
  } finally {
    ingestRunning = false;
  }
}

export function startSentimentScheduler(): void {
  if (ingestTimer) return;
  ingestTimer = setInterval(() => { void scheduledIngest(); }, SENTIMENT_INGEST_INTERVAL_MS);
  ingestStartupTimer = setTimeout(() => { void scheduledIngest(); }, 30_000);
  logger.info('[sentiment] 舆情自动采集已启动（每小时一次，启动 30 秒后首跑）');
}

export function stopSentimentScheduler(): void {
  if (ingestTimer) { clearInterval(ingestTimer); ingestTimer = null; }
  if (ingestStartupTimer) { clearTimeout(ingestStartupTimer); ingestStartupTimer = null; }
}
