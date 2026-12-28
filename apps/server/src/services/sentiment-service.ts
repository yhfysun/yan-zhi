// 舆情服务：资讯入库 + 情感分类（规则粗筛 + LLM 精判） + 企业档案关联 + 上市公司 K 线快照落库。
// 数据面四张表：sentiment_company / sentiment_news / sentiment_record / sentiment_kline。
// 分类与抽取复用统一 LLM 出口 chatViaRow（llm-call.ts），不新增 provider 配置。
// 舆情情报按公共数据读取；user_id 仅记录创建者，用于写入/删除边界。
import { createHash } from 'node:crypto';
import { db } from '../db.js';
import { createLogger } from './logger.js';
import { chatViaRow, type PlatformModelRow } from './llm-call.js';
import { getNewsFeed, getNewsQuoteDetail, getSectorSnapshot, searchQuotes } from './news-service.js';
import { modelPriorityOrderSql } from './model-ranking.js';
import {
  buildKlineAnalysisPrompt,
  buildKlineTechnicalSnapshot,
  buildRuleBasedKlineAnalysis,
  KLINE_ANALYSIS_SYSTEM_PROMPT,
  parseKlineAnalysisContent,
  type AnalysisSentimentSummary,
  type AnalysisSectorContext,
  type KlineAnalysisResult,
} from './sentiment-analysis.js';
import { searchPolicyWebContext, searchStockWebContext } from './stock-web-search.js';

const logger = createLogger('sentiment');

export type SentimentLabel = 'positive' | 'neutral' | 'negative';

let tablesReady = false;
let legacyGuestMigrationDone = false;

function ensureTables(): void {
  if (tablesReady) return;
  db.exec(`
    CREATE TABLE IF NOT EXISTS sentiment_company (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL DEFAULT 'guest',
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
      companies_extracted_at INTEGER,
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
    CREATE TABLE IF NOT EXISTS sentiment_analysis (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL DEFAULT 'guest',
      company_id TEXT NOT NULL,
      stock_code TEXT,
      as_of_date TEXT,
      bias TEXT NOT NULL,
      confidence TEXT,
      summary TEXT,
      source TEXT NOT NULL DEFAULT 'rules',
      result_json TEXT NOT NULL,
      generated_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_sentiment_analysis_generated ON sentiment_analysis(generated_at DESC);
    CREATE INDEX IF NOT EXISTS idx_sentiment_analysis_company ON sentiment_analysis(company_id, generated_at DESC);
  `);
  const newsColumns = db.prepare('PRAGMA table_info(sentiment_news)').all() as Array<{ name: string }>;
  if (!newsColumns.some((column) => column.name === 'companies_extracted_at')) {
    db.exec('ALTER TABLE sentiment_news ADD COLUMN companies_extracted_at INTEGER');
  }
  const companyColumns = db.prepare('PRAGMA table_info(sentiment_company)').all() as Array<{ name: string }>;
  if (!companyColumns.some((column) => column.name === 'user_id')) {
    db.exec("ALTER TABLE sentiment_company ADD COLUMN user_id TEXT NOT NULL DEFAULT 'guest'");
  }
  const analysisColumns = db.prepare('PRAGMA table_info(sentiment_analysis)').all() as Array<{ name: string }>;
  if (!analysisColumns.some((column) => column.name === 'user_id')) {
    db.exec("ALTER TABLE sentiment_analysis ADD COLUMN user_id TEXT NOT NULL DEFAULT 'guest'");
  }
  db.exec(`
    UPDATE sentiment_company SET user_id = 'guest' WHERE user_id IS NULL OR trim(user_id) = '';
    UPDATE sentiment_analysis SET user_id = 'guest' WHERE user_id IS NULL OR trim(user_id) = '';
    CREATE INDEX IF NOT EXISTS idx_sentiment_company_user ON sentiment_company(user_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_sentiment_analysis_user ON sentiment_analysis(user_id, generated_at DESC);
  `);
  migrateLegacyGuestSentimentToDefaultOwner();
  tablesReady = true;
}

export interface LegacyGuestMigrationResult {
  targetUserId: string;
  movedCompanies: number;
  mergedCompanies: number;
  movedAnalyses: number;
}

function legacyGuestMigrationEnabled(): boolean {
  const productMode = String(process.env.YZ_PRODUCT_MODE || '').trim().toLowerCase();
  const authMode = String(process.env.YZ_AUTH_MODE || '').trim().toLowerCase();
  return productMode !== 'personal' && authMode !== 'guest';
}

/**
 * 多用户改造前，舆情数据没有 user_id，后续迁移统一归到 guest。
 * 升级时把 guest 遗留数据并入默认管理员，并合并同名企业的关联、K 线与分析记录。
 * 舆情读取本身为全员共享，合并主要用于纠正旧数据归属并消除重复档案。
 */
export function migrateLegacyGuestSentimentToUser(targetUserId: string): LegacyGuestMigrationResult {
  const target = ownerOf(targetUserId);
  const result: LegacyGuestMigrationResult = {
    targetUserId: target,
    movedCompanies: 0,
    mergedCompanies: 0,
    movedAnalyses: 0,
  };
  if (target === 'guest') return result;

  const hasGuestData = db.prepare(
    `SELECT 1 FROM sentiment_company WHERE user_id = 'guest'
     UNION ALL
     SELECT 1 FROM sentiment_analysis WHERE user_id = 'guest'
     LIMIT 1`,
  ).get();
  if (!hasGuestData) return result;

  const tx = db.transaction(() => {
    result.movedAnalyses = Number((db.prepare(
      "SELECT COUNT(*) AS n FROM sentiment_analysis WHERE user_id = 'guest'",
    ).get() as any)?.n || 0);

    const guestCompanies = db.prepare(
      "SELECT * FROM sentiment_company WHERE user_id = 'guest' ORDER BY created_at ASC",
    ).all() as any[];

    for (const guest of guestCompanies) {
      const existing = db.prepare(
        `SELECT * FROM sentiment_company
         WHERE id <> ? AND lower(trim(name)) = lower(trim(?))
         ORDER BY CASE WHEN user_id = ? THEN 0 ELSE 1 END, created_at ASC LIMIT 1`,
      ).get(guest.id, guest.name, target) as any;

      if (!existing) {
        db.prepare('UPDATE sentiment_company SET user_id = ? WHERE id = ?').run(target, guest.id);
        result.movedCompanies += 1;
        continue;
      }

      // 保留目标企业，同时补齐它可能缺失的行情绑定。
      db.prepare(
        `UPDATE sentiment_company SET
           stock_code = COALESCE(NULLIF(stock_code, ''), ?),
           stock_name = COALESCE(NULLIF(stock_name, ''), ?),
           is_listed = MAX(is_listed, ?),
           kline_synced_at = COALESCE(kline_synced_at, ?),
           aliases_json = CASE WHEN aliases_json = '[]' AND ? <> '[]' THEN ? ELSE aliases_json END
         WHERE id = ?`,
      ).run(
        guest.stock_code || null,
        guest.stock_name || null,
        guest.is_listed || 0,
        guest.kline_synced_at || null,
        guest.aliases_json || '[]',
        guest.aliases_json || '[]',
        existing.id,
      );

      db.prepare(
        `INSERT OR IGNORE INTO sentiment_record (id, company_id, news_id, sentiment, score, created_at)
         SELECT 'srm_' || lower(hex(randomblob(12))), ?, news_id, sentiment, score, created_at
         FROM sentiment_record WHERE company_id = ?`,
      ).run(existing.id, guest.id);
      db.prepare('DELETE FROM sentiment_record WHERE company_id = ?').run(guest.id);

      db.prepare(
        `INSERT OR IGNORE INTO sentiment_kline
           (company_id, date, open, high, low, close, volume, updated_at)
         SELECT ?, date, open, high, low, close, volume, updated_at
         FROM sentiment_kline WHERE company_id = ?`,
      ).run(existing.id, guest.id);
      db.prepare('DELETE FROM sentiment_kline WHERE company_id = ?').run(guest.id);

      db.prepare(
        'UPDATE sentiment_analysis SET company_id = ?, user_id = ? WHERE company_id = ?',
      ).run(existing.id, target, guest.id);
      db.prepare('DELETE FROM sentiment_company WHERE id = ?').run(guest.id);
      result.mergedCompanies += 1;
    }

    // 指向未重复企业的分析记录在这里统一归到目标用户。
    db.prepare("UPDATE sentiment_analysis SET user_id = ? WHERE user_id = 'guest'").run(target);
  });
  tx();
  return result;
}

function migrateLegacyGuestSentimentToDefaultOwner(): void {
  if (legacyGuestMigrationDone) return;
  legacyGuestMigrationDone = true;
  if (!legacyGuestMigrationEnabled()) return;
  try {
    const target = db.prepare(
      `SELECT id FROM user
       WHERE id <> 'guest'
       ORDER BY CASE WHEN username = 'yanZhiPower' THEN 0 ELSE 1 END, created_at ASC
       LIMIT 1`,
    ).get() as { id: string } | undefined;
    if (!target) return;
    const result = migrateLegacyGuestSentimentToUser(target.id);
    if (result.movedCompanies || result.mergedCompanies || result.movedAnalyses) {
      logger.info(
        `[sentiment] 已合并 guest 历史数据到 ${result.targetUserId}: ` +
        `迁入企业 ${result.movedCompanies}，合并重名企业 ${result.mergedCompanies}，归属分析 ${result.movedAnalyses}`,
      );
    }
  } catch (error) {
    legacyGuestMigrationDone = false;
    logger.warn(`[sentiment] guest 历史数据合并失败: ${error instanceof Error ? error.message : String(error)}`);
  }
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

function ownerOf(userId?: string): string {
  return String(userId || '').trim() || 'guest';
}

function findModelRows(userId = 'guest'): PlatformModelRow[] {
  const owner = ownerOf(userId);
  return db.prepare(
    `SELECT m.id, m.model_id, p.id AS platform_id, p.id AS pid, p.name AS platform_name,
            p.api_url, p.api_key_enc, p.protocol, p.headers_json
     FROM model m JOIN platform p ON p.id = m.platform_id
     WHERE m.enabled = 1 AND m.type = 'llm' AND m.visible = 1 AND p.llm_enabled = 1
       AND (m.user_id = ? OR m.is_public = 1)
       AND (p.user_id = ? OR p.is_public = 1)
     ORDER BY ${modelPriorityOrderSql('m')},
       CASE
         WHEN lower(p.name) LIKE '%agnes%' OR lower(p.id) LIKE 'agens-%' THEN 0
         WHEN p.name LIKE '%讯飞%' OR lower(p.name) LIKE '%spark%' THEN 1
         WHEN lower(p.name) LIKE '%new-api%' THEN 3
         ELSE 2
       END,
       CASE WHEN m.is_default = 1 THEN 0 ELSE 1 END,
       m.created_at ASC`,
  ).all(owner, owner) as unknown as PlatformModelRow[];
}

function findModelRow(userId = 'guest'): PlatformModelRow | null {
  return findModelRows(userId)[0] || null;
}

/** 智能分析需要模型级降级：每个平台只试一次，避免 stuck 在同一个不可达网关的多个模型上。 */
function findAnalysisModelRows(userId = 'guest', limit = 4): PlatformModelRow[] {
  const seenEndpoints = new Set<string>();
  const result: PlatformModelRow[] = [];
  for (const row of findModelRows(userId)) {
    if (String(row.protocol || '').toLowerCase() === 'web-session') continue;
    const platformId = String(row.platform_id || row.pid || '');
    if (!platformId) continue;
    const endpointKey = `${row.protocol || ''}|${row.api_url || platformId}`;
    if (seenEndpoints.has(endpointKey)) continue;
    seenEndpoints.add(endpointKey);
    result.push(row);
    if (result.length >= limit) break;
  }
  return result;
}

interface LlmVerdict {
  index: number;
  sentiment: SentimentLabel;
  score: number;
  companies: Array<{ name: string; stock_code?: string }>;
}

/**
 * 精判失败的告警去抖：离线/断网时 `fetch failed` 会在每个批次、每轮采集反复刷屏
 * （一次同步最多 6 批 × 周期触发），把真实日志淹掉。这里对**同类失败**只保留窗口内的
 * 首条，其余累计计数、到窗口末尾汇总一次。纯降噪，不改变返回值与业务流程。
 */
const LLM_FAIL_WARN_WINDOW_MS = 5 * 60 * 1000;
let llmFailLastWarnAt = 0;
let llmFailSuppressed = 0;
function warnLlmClassifyFailure(message: string): void {
  const now = Date.now();
  if (now - llmFailLastWarnAt >= LLM_FAIL_WARN_WINDOW_MS) {
    const suffix = llmFailSuppressed > 0 ? `（近 ${Math.round((now - llmFailLastWarnAt) / 1000)}s 内另有 ${llmFailSuppressed} 次同类失败已省略）` : '';
    logger.warn(`LLM 精判失败：${message}${suffix}`);
    llmFailLastWarnAt = now;
    llmFailSuppressed = 0;
  } else {
    llmFailSuppressed += 1;
  }
}

/** 批量精判：一次调用处理一批新闻，输出情感 + 涉及企业（含股票代码可选）。 */
export async function llmClassifyBatch(
  items: Array<{ title: string; summary: string }>,
  userId = 'guest',
): Promise<LlmVerdict[]> {
  if (!items.length) return [];
  const model = findModelRow(userId);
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
    return parsed
      .filter((v) => valid.has(v.sentiment) && Number.isInteger(v.index))
      .map((v) => ({ ...v, companies: Array.isArray(v.companies) ? v.companies : [] }));
  } catch (error) {
    warnLlmClassifyFailure(error instanceof Error ? error.message : String(error));
    return [];
  }
}

// ---------- 企业档案 ----------

export interface CompanyRow {
  id: string;
  user_id: string;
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
    user_id: row.user_id || 'guest',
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

function normalizeCompanyLookup(value: string): string {
  return String(value || '').toLowerCase().replace(/[\s·._\-()（）]/g, '');
}

/** 按企业名自动匹配行情标的：优先同名/前缀/包含关系，避免短词误配到权证等衍生品。 */
async function resolveListedCompany(name: string): Promise<{ code: string; name: string } | null> {
  try {
    const key = normalizeCompanyLookup(name);
    if (!key) return null;
    const rows = await searchQuotes(name);
    let best: { code: string; name: string; score: number } | null = null;
    for (const row of rows) {
      const normalized = normalizeCompanyLookup(row.name);
      const codeMatch = row.code.toLowerCase() === key || row.code.toLowerCase().endsWith(key);
      const score = codeMatch
        ? 100
        : normalized === key
          ? 95
          : normalized.startsWith(key)
            ? 80
            : normalized.includes(key)
              ? 70
              : key.includes(normalized) && normalized.length >= 2
                ? 60
                : 0;
      if (!score) continue;
      if (!best || score > best.score) best = { code: row.code, name: row.name, score };
    }
    if (!best) return null;
    const detail = await getNewsQuoteDetail(best.code);
    return { code: detail.quote.code, name: detail.quote.name };
  } catch {
    return null;
  }
}

async function resolveRequestedStockCode(stockCode: string): Promise<{ code: string; name: string }> {
  try {
    const detail = await getNewsQuoteDetail(stockCode.trim());
    return { code: detail.quote.code, name: detail.quote.name };
  } catch (error) {
    throw new Error(`股票代码无效：${error instanceof Error ? error.message : String(error)}`);
  }
}

function bindListedCompany(
  company: CompanyRow,
  matched: { code: string; name: string },
): CompanyRow {
  const aliases = new Set(company.aliases);
  if (normalizeCompanyLookup(matched.name) !== normalizeCompanyLookup(company.name)) {
    aliases.add(matched.name);
  }
  const aliasList = [...aliases].slice(0, 10);
  db.prepare(
    `UPDATE sentiment_company
     SET stock_code = ?, stock_name = ?, is_listed = 1, kline_synced_at = NULL, aliases_json = ?
     WHERE id = ?`,
  ).run(matched.code, matched.name, JSON.stringify(aliasList), company.id);
  return getCompany(company.id) || {
    ...company,
    aliases: aliasList,
    stock_code: matched.code,
    stock_name: matched.name,
    is_listed: true,
    kline_synced_at: null,
  };
}

export function listCompanies(_userId = 'guest'): CompanyRow[] {
  ensureTables();
  return (db.prepare(
    'SELECT * FROM sentiment_company ORDER BY created_at DESC',
  ).all() as any[]).map(rowToCompany);
}

export function getCompany(id: string, _userId = 'guest'): CompanyRow | null {
  ensureTables();
  const row = db.prepare('SELECT * FROM sentiment_company WHERE id = ?').get(id) as any;
  return row ? rowToCompany(row) : null;
}

export async function createCompany(
  input: { name: string; aliases?: string[]; stockCode?: string },
  userId = 'guest',
): Promise<CompanyRow> {
  ensureTables();
  const owner = ownerOf(userId);
  const name = String(input.name || '').trim();
  if (!name || name.length > 60) throw new Error('企业名称不能为空且不超过 60 字');
  const existing = db.prepare(
    `SELECT * FROM sentiment_company
     WHERE lower(trim(name)) = lower(trim(?))
     ORDER BY CASE WHEN user_id = ? THEN 0 ELSE 1 END, created_at ASC
     LIMIT 1`,
  ).get(name, owner) as any;
  if (existing) {
    if (!existing.stock_code && input.stockCode?.trim()) {
      const matched = await resolveRequestedStockCode(input.stockCode);
      return bindListedCompany(rowToCompany(existing), matched);
    }
    if (!existing.stock_code) {
      const matched = await resolveListedCompany(name);
      if (matched) return bindListedCompany(rowToCompany(existing), matched);
    }
    return rowToCompany(existing);
  }

  let isListed = 0;
  let stockCode: string | null = null;
  let stockName: string | null = null;
  if (input.stockCode?.trim()) {
    const matched = await resolveRequestedStockCode(input.stockCode);
    stockCode = matched.code;
    stockName = matched.name;
    isListed = 1;
  } else {
    // 用户只填“小米/贵州茅台”时自动查找对应上市公司并绑定行情代码。
    const matched = await resolveListedCompany(name);
    if (matched) {
      stockCode = matched.code;
      stockName = matched.name;
      isListed = 1;
    }
  }
  const aliases = new Set((input.aliases || []).map((a) => a.trim()).filter(Boolean));
  if (stockName && normalizeCompanyLookup(stockName) !== normalizeCompanyLookup(name)) aliases.add(stockName);
  const company: CompanyRow = {
    id: newId('co'),
    user_id: owner,
    name,
    aliases: [...aliases].slice(0, 10),
    stock_code: stockCode,
    stock_name: stockName,
    is_listed: !!isListed,
    kline_synced_at: null,
    created_at: Date.now(),
  };
  db.prepare(
    `INSERT INTO sentiment_company (id, user_id, name, aliases_json, stock_code, stock_name, is_listed, kline_synced_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(company.id, owner, company.name, JSON.stringify(company.aliases), company.stock_code, company.stock_name, isListed, null, company.created_at);
  return company;
}

export function deleteCompany(id: string, userId = 'guest'): boolean {
  ensureTables();
  const owner = ownerOf(userId);
  const info = db.prepare('DELETE FROM sentiment_company WHERE id = ? AND user_id = ?').run(id, owner);
  if (info.changes > 0) {
    db.prepare('DELETE FROM sentiment_record WHERE company_id = ?').run(id);
    db.prepare('DELETE FROM sentiment_kline WHERE company_id = ?').run(id);
    db.prepare('DELETE FROM sentiment_analysis WHERE company_id = ?').run(id);
  }
  return info.changes > 0;
}

// ---------- K 线快照 ----------

export async function syncKline(companyId: string, userId = 'guest'): Promise<number> {
  ensureTables();
  const owner = ownerOf(userId);
  const company = getCompany(companyId, owner);
  if (!company?.stock_code || !company.is_listed) throw new Error('该公司未绑定有效股票代码');
  const detail = await getNewsQuoteDetail(company.stock_code, true);
  if (!detail.kline.length) throw new Error('行情源未返回 K 线数据');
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

export function listKline(
  companyId: string,
  userId = 'guest',
): Array<{ date: string; open: number; high: number; low: number; close: number; volume: number }> {
  ensureTables();
  if (!getCompany(companyId, ownerOf(userId))) return [];
  return db.prepare(
    'SELECT date, open, high, low, close, volume FROM sentiment_kline WHERE company_id = ? ORDER BY date ASC',
  ).all(companyId) as any[];
}

export interface SavedKlineAnalysis extends KlineAnalysisResult {
  recordId: string;
}

function saveKlineAnalysis(result: KlineAnalysisResult, userId = 'guest'): string {
  const id = newId('sa');
  const owner = ownerOf(userId);
  db.prepare(
    `INSERT INTO sentiment_analysis
       (id, user_id, company_id, stock_code, as_of_date, bias, confidence, summary, source, result_json, generated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    owner,
    result.companyId,
    result.stockCode,
    result.asOfDate,
    result.bias,
    result.confidence,
    result.summary,
    result.source,
    JSON.stringify(result),
    result.generatedAt,
  );
  return id;
}

export function listKlineAnalyses(
  opts: { companyId?: string; limit?: number; offset?: number; userId?: string } = {},
): SavedKlineAnalysis[] {
  ensureTables();
  const limit = Math.min(Math.max(opts.limit ?? 50, 1), 200);
  const offset = Math.max(opts.offset ?? 0, 0);
  const rows = opts.companyId
    ? db.prepare(
      `SELECT id, result_json FROM sentiment_analysis
       WHERE company_id = ? ORDER BY generated_at DESC, rowid DESC LIMIT ? OFFSET ?`,
    ).all(opts.companyId, limit, offset) as any[]
    : db.prepare(
      `SELECT id, result_json FROM sentiment_analysis
       ORDER BY generated_at DESC, rowid DESC LIMIT ? OFFSET ?`,
    ).all(limit, offset) as any[];
  const out: SavedKlineAnalysis[] = [];
  for (const row of rows) {
    try {
      const parsed = JSON.parse(row.result_json) as KlineAnalysisResult;
      out.push({ ...parsed, recordId: row.id });
    } catch {
      // 历史坏 JSON 不拖垮整页，后续记录继续返回。
    }
  }
  return out;
}

async function runSentimentAnalysis(
  companyId: string,
  userId: string,
  requireKline: boolean,
): Promise<KlineAnalysisResult> {
  ensureTables();
  const owner = ownerOf(userId);
  const company = getCompany(companyId, owner);
  if (!company) throw new Error('企业不存在');
  if (requireKline && (!company.is_listed || !company.stock_code)) {
    throw new Error('该公司未绑定有效股票代码');
  }
  const bars = company.is_listed && company.stock_code ? listKline(companyId, owner) : [];
  if (requireKline && !bars.length) throw new Error('暂无 K 线数据，无法生成智能分析');
  const technical = bars.length ? buildKlineTechnicalSnapshot(bars) : null;
  const recentTrend = sentimentTrend(companyId, 30, owner);
  const sentiment: AnalysisSentimentSummary = {
    windowDays: 30,
    positive: recentTrend.reduce((sum, point) => sum + point.positive, 0),
    neutral: recentTrend.reduce((sum, point) => sum + point.neutral, 0),
    negative: recentTrend.reduce((sum, point) => sum + point.negative, 0),
    total: recentTrend.reduce((sum, point) => sum + point.positive + point.neutral + point.negative, 0),
  };
  const recentNews = listSentimentNews({ companyId, limit: 12 }, owner).map((item) => ({
    title: item.title,
    sentiment: item.sentiment,
    publishedAt: item.published_at,
    summary: item.summary,
    source: item.source,
    url: item.url,
  }));
  const searchInput = {
    name: company.name,
    stockName: company.stock_name,
    stockCode: company.stock_code,
  };
  const sectorContextPromise: Promise<AnalysisSectorContext> = getSectorSnapshot()
    .then((snapshot) => ({
      status: 'ok' as const,
      updatedAt: snapshot.updatedAt,
      source: snapshot.source,
      leaders: snapshot.leaders.map((item) => ({
        name: item.name,
        changePercent: item.changePercent,
        leader: item.leader,
        leaderChangePercent: item.leaderChangePercent,
      })),
      laggards: snapshot.laggards.map((item) => ({
        name: item.name,
        changePercent: item.changePercent,
        leader: item.leader,
        leaderChangePercent: item.leaderChangePercent,
      })),
    }))
    .catch((error) => {
      logger.warn(`行业板块快照读取失败，降级为资讯与政策研判: ${error instanceof Error ? error.message : String(error)}`);
      return {
        status: 'unavailable' as const,
        updatedAt: 0,
        source: '',
        leaders: [],
        laggards: [],
      };
    });
  const [webSearch, policySearch, sectorContext] = await Promise.all([
    searchStockWebContext(searchInput),
    searchPolicyWebContext(searchInput),
    sectorContextPromise,
  ]);
  const base = buildRuleBasedKlineAnalysis({
    companyId,
    companyName: company.name,
    stockCode: company.stock_code || '',
    stockName: company.stock_name || company.name,
    technical,
    sentiment,
    webSearch,
    policySearch,
    recentNews,
    sectorContext,
  });

  let finalResult = base;
  const models = findAnalysisModelRows(owner);
  for (const model of models) {
    try {
      const { content } = await chatViaRow(model, [
        { role: 'system', content: KLINE_ANALYSIS_SYSTEM_PROMPT },
        { role: 'user', content: buildKlineAnalysisPrompt(base, recentNews) },
      ], { maxTokens: 2600, signal: AbortSignal.timeout(25_000) });
      const parsed = parseKlineAnalysisContent(content, policySearch);
      if (!parsed) {
        const preview = String(content || '').replace(/\s+/g, ' ').slice(0, 240);
        logger.warn(`舆情综合研判结果格式无效 ${company.name} model=${model.model_id || 'unknown'} preview=${preview}`);
        continue;
      }
      finalResult = {
        ...base,
        ...parsed,
        intelligence: parsed.intelligence || base.intelligence,
        source: 'llm',
        generatedAt: Date.now(),
      };
      break;
    } catch (error) {
      logger.warn(`舆情综合研判调用失败 ${company.name} model=${model.model_id || 'unknown'}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  saveKlineAnalysis(finalResult, owner);
  return finalResult;
}

/**
 * 企业舆情综合研判：有 K 线时叠加技术面，无 K 线时仍输出大方向、行业、趋势与政策解读。
 * 模型不可用时自动退回规则结果，不让整个入口失效。
 */
export async function analyzeCompanyIntelligence(
  companyId: string,
  userId = 'guest',
): Promise<KlineAnalysisResult> {
  return runSentimentAnalysis(companyId, userId, false);
}

/** 保留旧入口语义：仅分析已绑定 K 线的上市公司。 */
export async function analyzeKlineTrend(companyId: string, userId = 'guest'): Promise<KlineAnalysisResult> {
  return runSentimentAnalysis(companyId, userId, true);
}

// ---------- 新闻入库 + 关联 ----------

export interface IngestSummary {
  scanned: number;
  newNews: number;
  llmCalls: number;
  records: number;
  klineSynced: number;
}

export interface IngestOptions {
  /** 调用方用户；数据、模型与自动抽取企业均归属该用户。 */
  userId?: string;
  /** 只回扫这些企业（添加企业/单企业刷新）；不传则处理全部企业。 */
  companyIds?: string[];
  /** 强制刷新目标企业的 K 线，忽略 4 小时缓存窗口。 */
  forceKline?: boolean;
}

function companyMatchesText(company: CompanyRow, text: string): boolean {
  const haystack = String(text || '').toLowerCase();
  return [company.name, ...company.aliases].some((name) => {
    const needle = String(name || '').trim().toLowerCase();
    return needle.length >= 2 && haystack.includes(needle);
  });
}

function matchCompanies(text: string, candidates: CompanyRow[]): CompanyRow[] {
  return candidates.filter((company) => companyMatchesText(company, text));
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
 * 舆情采集流水线：拉取财经 RSS → 未入库的做规则分类 → 批量 LLM 精判与抽取企业
 * → 命中企业档案的生成舆情记录 → 上市公司增量同步 K 线。
 */
export async function ingestSentimentNews(options: IngestOptions = {}): Promise<IngestSummary> {
  ensureTables();
  const owner = ownerOf(options.userId);
  const summary: IngestSummary = { scanned: 0, newNews: 0, llmCalls: 0, records: 0, klineSynced: 0 };
  const targetIds = new Set((options.companyIds || []).map((id) => String(id || '').trim()).filter(Boolean));
  const targetCompanies = [...targetIds]
    .map((id) => getCompany(id, owner))
    .filter(Boolean) as CompanyRow[];

  // 财务频道只有 40 条；合并推荐频道能显著扩大“最近舆情”的覆盖率，按 URL 去重后取最新 80 条。
  const feeds = await Promise.allSettled([getNewsFeed('finance'), getNewsFeed('top')]);
  if (feeds[0].status === 'rejected' && feeds[1].status === 'rejected') throw feeds[0].reason;
  const merged = new Map<string, { url: string; title: string; summary: string; source: string; category: string; publishedAt: number }>();
  for (const settled of feeds) {
    if (settled.status !== 'fulfilled') continue;
    for (const item of settled.value.items) {
      if (!merged.has(item.url)) merged.set(item.url, item);
    }
  }
  const feedItems = [...merged.values()].sort((a, b) => b.publishedAt - a.publishedAt).slice(0, 80);
  const feed = { items: feedItems };
  const newPendingIds = new Set<string>();
  const newIds = new Set<string>();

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
    newIds.add(id);

    const rule = classifyByRule(item.title, item.summary);
    if (rule.confident) {
      db.prepare('UPDATE sentiment_news SET sentiment = ?, score = ?, method = ? WHERE id = ?')
        .run(rule.sentiment, rule.score, 'rule', id);
    } else {
      newPendingIds.add(id);
    }
  }

  // 企业抽取对所有新资讯都要跑；规则已判情感的中性/单边新闻也不能跳过，否则永远发现不了小米这类常规新闻里的企业。
  // 常规采集顺带回填最近未抽取的旧资讯；单企业刷新只处理本轮新资讯，避免无谓放大 LLM 调用。
  const extractionRows = targetCompanies.length
    ? db.prepare(
      `SELECT id, title, summary FROM sentiment_news
       WHERE id IN (${[...newIds].map(() => '?').join(',') || 'NULL'}) AND companies_extracted_at IS NULL
       ORDER BY published_at DESC`,
    ).all(...newIds)
    : db.prepare(
      `SELECT id, title, summary FROM sentiment_news
       WHERE companies_extracted_at IS NULL
       ORDER BY published_at DESC LIMIT 60`,
    ).all();

  // LLM 精判 + 企业抽取（每批 10 条）
  const llmCompanyNamesByNews = new Map<string, Set<string>>();
  const BATCH = 10;
  for (let i = 0; i < extractionRows.length; i += BATCH) {
    const batch = extractionRows.slice(i, i + BATCH) as Array<{ id: string; title: string; summary: string }>;
    summary.llmCalls += 1;
    const verdicts = await llmClassifyBatch(batch, owner);
    const verdictById = new Map(verdicts.map((v) => [v.index, v]));
    for (const item of batch) {
      const verdict = verdictById.get(Number(batch.indexOf(item)));
      if (!verdict) continue;
      if (newPendingIds.has(item.id)) {
        db.prepare('UPDATE sentiment_news SET sentiment = ?, score = ?, method = ? WHERE id = ?')
          .run(verdict.sentiment, verdict.score, 'llm', item.id);
      }
      const names = llmCompanyNamesByNews.get(item.id) || new Set<string>();
      for (const extracted of verdict.companies.slice(0, 3)) {
        const name = String(extracted.name || '').trim();
        if (name.length < 2 || name.length > 60) continue;
        // 旧库的 sentiment_company.name 没有唯一约束，不能依赖 ON CONFLICT(name)。
        const exists = db.prepare(
          'SELECT 1 FROM sentiment_company WHERE lower(trim(name)) = lower(trim(?)) LIMIT 1',
        ).get(name);
        if (!exists) {
          // LLM 给的股票代码仅作线索，统一交给行情搜索校验后再绑定，避免格式错误让公司永久卡在 is_listed=1。
          db.prepare(
            `INSERT INTO sentiment_company (id, user_id, name, aliases_json, stock_code, stock_name, is_listed, kline_synced_at, created_at)
             VALUES (?, ?, ?, '[]', NULL, NULL, 0, NULL, ?)`,
          ).run(newId('co'), owner, name, Date.now());
        }
        names.add(name);
      }
      if (names.size) llmCompanyNamesByNews.set(item.id, names);
      db.prepare('UPDATE sentiment_news SET companies_extracted_at = ? WHERE id = ?').run(Date.now(), item.id);
    }
  }

  // 企业关联：
  //  - 常规采集只处理 processed=0 的新文章；
  //  - 指定企业回扫时也检查已处理过的旧文章，解决“先有新闻、后添加企业”永远关联不到的问题。
  const newsRows = targetCompanies.length
    ? db.prepare(
      `SELECT id, title, summary, sentiment, score, processed FROM sentiment_news
       ORDER BY published_at DESC LIMIT 300`,
    ).all() as any[]
    : db.prepare(
      `SELECT id, title, summary, sentiment, score, processed FROM sentiment_news
       WHERE processed = 0 ORDER BY published_at DESC LIMIT 200`,
    ).all() as any[];
  for (const row of newsRows) {
    const text = `${row.title} ${row.summary}`;
    const companies = targetCompanies.length && row.processed
      ? targetCompanies.filter((company) => companyMatchesText(company, text))
      : matchCompanies(text, listCompanies(owner));
    if (!row.processed) {
      db.prepare('UPDATE sentiment_news SET companies_json = ?, processed = 1 WHERE id = ?')
        .run(JSON.stringify(companies.map((c) => c.name)), row.id);
    }
    if (!companies.length) continue;
    for (const company of companies) {
      if (linkRecord(company.id, row.id, row.sentiment, row.score)) summary.records += 1;
    }
  }

  // LLM 抽出的名称不一定与正文原词完全一致（如“小米集团” vs “小米”），直接补关联避免漏掉。
  for (const [newsId, names] of llmCompanyNamesByNews) {
    const news = db.prepare('SELECT companies_json, sentiment, score FROM sentiment_news WHERE id = ?').get(newsId) as any;
    if (!news) continue;
    const listed = new Set<string>(JSON.parse(news.companies_json || '[]'));
    for (const name of names) {
      const company = db.prepare(
        `SELECT id, name FROM sentiment_company
         WHERE lower(trim(name)) = lower(trim(?)) LIMIT 1`,
      ).get(name) as any;
      if (!company) continue;
      listed.add(company.name);
      if (linkRecord(company.id, newsId, news.sentiment, news.score)) summary.records += 1;
    }
    db.prepare('UPDATE sentiment_news SET companies_json = ?, processed = 1 WHERE id = ?')
      .run(JSON.stringify([...listed]), newsId);
  }

  // 股票 K 线独立于“本轮是否命中新闻”刷新：单企业回扫强制拉取，常规采集刷新超过 4 小时的缓存。
  const klineTargets = targetCompanies.length ? targetCompanies : listCompanies(owner);
  const syncedIds = new Set<string>();
  for (const target of klineTargets) {
    if (syncedIds.has(target.id)) continue;
    let fresh = getCompany(target.id, owner) || target;
    // 旧档案与 LLM 自动抽取的企业可能还没绑定行情代码；每轮采集都补查一次。
    if (!fresh.stock_code) {
      const matched = await resolveListedCompany(fresh.name);
      if (matched) fresh = bindListedCompany(fresh, matched);
    }
    if (!fresh.is_listed || !fresh.stock_code) continue;
    const stale = !fresh.kline_synced_at || Date.now() - fresh.kline_synced_at > 4 * 60 * 60_000;
    if (!options.forceKline && !stale) continue;
    try {
      await syncKline(fresh.id, owner);
      syncedIds.add(fresh.id);
      summary.klineSynced += 1;
    } catch (error) {
      logger.warn(`K线同步失败 ${fresh.name}: ${error instanceof Error ? error.message : String(error)}`);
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

export function listSentimentNews(
  opts: { companyId?: string; sentiment?: SentimentLabel; limit?: number; offset?: number } = {},
  _userId = 'guest',
): SentimentNewsRow[] {
  ensureTables();
  const limit = Math.min(Math.max(opts.limit ?? 50, 1), 200);
  const offset = Math.max(opts.offset ?? 0, 0);
  if (opts.companyId) {
    if (!getCompany(opts.companyId)) return [];
    const rows = db.prepare(
      `SELECT n.* FROM sentiment_news n
       JOIN sentiment_record r ON r.news_id = n.id
       JOIN sentiment_company c ON c.id = r.company_id
       WHERE r.company_id = ? ${opts.sentiment ? 'AND n.sentiment = ?' : ''}
       ORDER BY n.published_at DESC LIMIT ? OFFSET ?`,
    ).all(...(opts.sentiment
      ? [opts.companyId, opts.sentiment, limit, offset]
      : [opts.companyId, limit, offset])) as any[];
    return rows.map(toNewsRow);
  }
  const rows = db.prepare(
    `SELECT DISTINCT n.* FROM sentiment_news n
     JOIN sentiment_record r ON r.news_id = n.id
     JOIN sentiment_company c ON c.id = r.company_id
     ${opts.sentiment ? 'WHERE n.sentiment = ?' : ''}
     ORDER BY n.published_at DESC LIMIT ? OFFSET ?`,
  ).all(...(opts.sentiment ? [opts.sentiment, limit, offset] : [limit, offset])) as any[];
  return rows.map(toNewsRow);
}

export interface TrendPoint {
  date: string;
  positive: number;
  neutral: number;
  negative: number;
}

export function sentimentTrend(companyId?: string, days = 30, _userId = 'guest'): TrendPoint[] {
  ensureTables();
  const since = Date.now() - days * 24 * 60 * 60_000;
  const where = companyId
    ? 'WHERE n.published_at >= ? AND r.company_id = ?'
    : 'WHERE n.published_at >= ?';
  const params = companyId ? [since, companyId] : [since];
  const rows = db.prepare(
    `SELECT date(n.published_at / 1000, 'unixepoch', 'localtime') AS day, n.sentiment, COUNT(*) AS cnt
     FROM sentiment_news n
     JOIN sentiment_record r ON r.news_id = n.id
     JOIN sentiment_company c ON c.id = r.company_id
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

export function sentimentCounts(companyId?: string, _userId = 'guest'): Record<SentimentLabel, number> {
  ensureTables();
  const base: Record<SentimentLabel, number> = { positive: 0, neutral: 0, negative: 0 };
  if (companyId) {
    if (!getCompany(companyId)) return base;
    const row = db.prepare(
      // ★ n. 必须限定：sentiment_record 与 sentiment_news 都有 sentiment 列，
      //   裸写 SELECT sentiment 报 ambiguous column name（2026-12-15 添加企业实报）。
      `SELECT n.sentiment, COUNT(*) AS cnt FROM sentiment_record r
       JOIN sentiment_news n ON n.id = r.news_id
       JOIN sentiment_company c ON c.id = r.company_id
       WHERE r.company_id = ? GROUP BY n.sentiment`,
    ).all(companyId) as any[];
    for (const r of row) base[r.sentiment as SentimentLabel] = r.cnt;
    return base;
  }
  const rows = db.prepare(
    `SELECT n.sentiment, COUNT(*) AS cnt
     FROM sentiment_news n
     JOIN sentiment_record r ON r.news_id = n.id
     JOIN sentiment_company c ON c.id = r.company_id
     GROUP BY n.sentiment`,
  ).all() as any[];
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
    const collector = db.prepare(
      `SELECT id FROM user
       WHERE id <> 'guest'
       ORDER BY CASE WHEN username = 'yanZhiPower' THEN 0 ELSE 1 END, created_at ASC
       LIMIT 1`,
    ).get() as { id: string } | undefined;
    const owner = collector?.id || 'guest';
    try {
      const summary = await ingestSentimentNews({ userId: owner });
      if (summary.newNews || summary.records) {
        logger.info(`[sentiment] 定时采集完成(${owner}): 扫描${summary.scanned} 新增${summary.newNews} LLM${summary.llmCalls}次 关联${summary.records}条 K线${summary.klineSynced}家`);
      }
    } catch (error) {
      logger.warn(`[sentiment] 定时采集失败(${owner}): ${error instanceof Error ? error.message : String(error)}`);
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
