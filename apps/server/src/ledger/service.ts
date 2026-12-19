// 随手记（个人账本）· 核心模块服务
// 复用已从插件移植过来、且带完整测试的纯 JS 领域逻辑（./model.js / ./parse.js），
// 只把「持久化」从插件的 ctx.storage 换成本进程的 SQLite 表 ledger_state（每 uid 一条 JSON blob）。
// 设计口径与插件版一致：金额一律内部整数「分」，报表由 buildReport 统一产出，前后端不分叉。
import { db } from '../db.js';
import {
  defaultState, normalizeRecord, tidyRecord, buildReport, reportDigest,
  filterRecords, sortRecords, accountBalances, normalizeBudgets,
  dueReminders, fromCents,
  SCHEMA_VERSION, DEFAULT_CATEGORIES, DEFAULT_ACCOUNTS, BASE_CURRENCY,
} from './model.js';
import { parseOne, parseMulti } from './parse.js';
import { parseBill, draftToRaw } from './import.js';
import { queryBillDownloadUrl, downloadBillCsvs, type AlipayConfig } from './alipay-bill.js';
import { queryWechatBillUrl, downloadWechatBill, type WechatConfig } from './wechat-bill.js';
import { fetchTaobaoTrades, type TaobaoConfig } from './taobao-bill.js';

const MAX_RECORDS = 20000;

interface LedgerState {
  schema: number;
  records: any[];
  categories: any[];
  accounts: any[];
  budgets: Record<string, unknown>;
  settings: Record<string, unknown>;
  remindLog: string[];
  rev: number;
  updatedAt: number;
}

let ready = false;
function ensureTable(): void {
  if (ready) return;
  db.exec(`CREATE TABLE IF NOT EXISTS ledger_state (
    uid TEXT PRIMARY KEY,
    data TEXT NOT NULL,
    rev INTEGER NOT NULL DEFAULT 0,
    updated INTEGER NOT NULL DEFAULT 0
  )`);
  ready = true;
}

function normCategory(c: any) {
  if (!c || typeof c !== 'object' || !c.name) return null;
  return { name: String(c.name).slice(0, 24), icon: String(c.icon || '').slice(0, 8), color: String(c.color || '#64748b').slice(0, 16) };
}
function normAccount(a: any) {
  if (!a || typeof a !== 'object' || !a.name) return null;
  return { name: String(a.name).slice(0, 24), kind: String(a.kind || 'other').slice(0, 16), initial: a.initial === undefined ? 0 : Number(a.initial) || 0 };
}

const CUSTOM_LOOKUP_COLORS = [
  '#f97316', '#0ea5e9', '#a855f7', '#16a34a',
  '#ec4899', '#ef4444', '#6366f1', '#0d9488',
];

/**
 * 用户手动填写的分类/账户自动进入账本字典，下一次可直接从下拉选择。
 * 这样既允许自由输入，又不会每次都要求重复输入。
 */
function rememberCustomLookups(st: LedgerState, record: any): void {
  const categoryName = String(record?.category || '').slice(0, 24);
  if (categoryName && !st.categories.some((item) => item.name === categoryName)) {
    st.categories.push({
      name: categoryName,
      kind: record.type === 'income' ? 'income' : 'expense',
      color: CUSTOM_LOOKUP_COLORS[st.categories.length % CUSTOM_LOOKUP_COLORS.length],
      keywords: [],
    });
  }
  const accountNames = [
    String(record?.account || '').slice(0, 24),
    String(record?.toAccount || '').slice(0, 24),
  ].filter(Boolean);
  for (const name of accountNames) {
    if (!st.accounts.some((item) => item.name === name)) {
      st.accounts.push({ name, kind: 'other', initial: 0 });
    }
  }
}
function uniqBy(arr: any[], key: string) {
  const seen = new Set(); const out: any[] = [];
  for (const x of arr) { if (!x || seen.has(x[key])) continue; seen.add(x[key]); out.push(x); }
  return out;
}
function mergeDefaults(cur: any[], defs: any[]) {
  const out = cur.slice();
  for (const d of defs) if (!out.some((x) => x.name === d.name)) out.push({ ...d });
  return out;
}

function hydrate(raw: any): LedgerState {
  const base = defaultState() as LedgerState;
  if (!raw || typeof raw !== 'object') return base;
  const st: LedgerState = { ...base, ...raw };
  st.categories = uniqBy((Array.isArray(raw.categories) ? raw.categories : []).map(normCategory).filter(Boolean), 'name');
  st.accounts = uniqBy((Array.isArray(raw.accounts) ? raw.accounts : []).map(normAccount).filter(Boolean), 'name');
  if (!st.categories.length) st.categories = DEFAULT_CATEGORIES.map((c: any) => ({ ...c }));
  if (!st.accounts.length) st.accounts = DEFAULT_ACCOUNTS.map((a: any) => ({ ...a }));
  st.budgets = normalizeBudgets(raw.budgets) as Record<string, unknown>;
  st.settings = Object.assign({ budgetWarn: 0.8, staleDays: 5, monthlyReview: true, currency: BASE_CURRENCY }, raw.settings || {});
  st.remindLog = Array.isArray(raw.remindLog) ? raw.remindLog.map(String).slice(-500) : [];
  st.records = Array.isArray(raw.records) ? raw.records.map(tidyRecord).filter(Boolean) : [];
  if (st.schema !== SCHEMA_VERSION) {
    st.categories = mergeDefaults(st.categories, DEFAULT_CATEGORIES);
    st.accounts = mergeDefaults(st.accounts, DEFAULT_ACCOUNTS);
    st.schema = SCHEMA_VERSION;
  }
  st.rev = Number(raw.rev) || 0;
  return st;
}

function load(uid: string): LedgerState {
  ensureTable();
  const row = db.prepare('SELECT data, rev, updated FROM ledger_state WHERE uid = ?').get(uid) as { data: string; rev: number; updated: number } | undefined;
  if (!row) return defaultState() as LedgerState;
  let parsed: any = {};
  try { parsed = JSON.parse(row.data); } catch { parsed = {}; }
  const st = hydrate(parsed);
  st.rev = Number(row.rev) || st.rev || 0;
  st.updatedAt = Number(row.updated) || st.updatedAt || 0;
  return st;
}

function persist(uid: string, st: LedgerState): void {
  ensureTable();
  st.rev = (Number(st.rev) || 0) + 1;
  st.updatedAt = Date.now();
  db.prepare(`INSERT INTO ledger_state (uid, data, rev, updated) VALUES (?, ?, ?, ?)
    ON CONFLICT(uid) DO UPDATE SET data = excluded.data, rev = excluded.rev, updated = excluded.updated`)
    .run(uid, JSON.stringify({ ...st, records: st.records.map(tidyRecord).filter(Boolean) }), st.rev, st.updatedAt);
}

/** 把解析草稿按稳定 key 去重后入库（alipay/wechat/taobao 共用一套口径）。调用方负责 persist。 */
function commitDrafts(st: LedgerState, drafts: any[]) {
  const existing = new Set(st.records.map((x) => x.id));
  const seen = new Set<string>();
  const raws: any[] = [];
  let dup = 0;
  for (const d of drafts) {
    if (!d || !d.key) continue;
    if (existing.has(d.key) || seen.has(d.key)) { dup++; continue; }
    seen.add(d.key);
    raws.push(draftToRaw(d));
  }
  const added: any[] = [];
  const errors: any[] = [];
  for (let i = 0; i < raws.length; i++) {
    const v = normalizeRecord(raws[i], { categories: st.categories, accounts: st.accounts, now: Date.now() });
    if (v.ok) {
      added.push(v.record);
      rememberCustomLookups(st, v.record);
    } else errors.push({ index: i, error: v.error });
  }
  if (added.length) st.records.push(...added);
  return { added, dup, errors };
}

/** 领域操作 —— 路由与（未来）agent 工具共用同一套，口径不分叉 */
export const ledgerService = {
  getState(uid: string) {
    const st = load(uid);
    // count 只算未删除（软删 rec.deleted=1 的记录不进计数），否则「明细」角标/「共 N 笔」
    // 会把已删的也算进去，和列表（已过滤 deleted）对不上。
    return { ...st, records: undefined, count: st.records.filter((r) => r && !r.deleted).length };
  },
  records(uid: string, filter: Record<string, unknown> = {}) {
    const st = load(uid);
    const rows = sortRecords(filterRecords(st.records, filter as any), (filter.order as any) || 'desc');
    return { items: rows, rev: st.rev };
  },
  add(uid: string, raw: any) {
    const st = load(uid);
    if (st.records.length >= MAX_RECORDS) return { ok: false, error: `账本已达 ${MAX_RECORDS} 条上限` };
    const v = normalizeRecord(raw, { categories: st.categories, accounts: st.accounts, now: Date.now() });
    if (!v.ok) return v;
    st.records.push(v.record);
    rememberCustomLookups(st, v.record);
    persist(uid, st);
    return { ok: true, record: v.record, warnings: v.warnings, total: st.records.length };
  },
  addMany(uid: string, raws: any[]) {
    const st = load(uid);
    const added: any[] = []; const errors: any[] = [];
    for (let i = 0; i < (raws || []).length; i++) {
      const v = normalizeRecord(raws[i], { categories: st.categories, accounts: st.accounts, now: Date.now() });
      if (v.ok) {
        added.push(v.record);
        rememberCustomLookups(st, v.record);
      } else errors.push({ index: i, error: v.error });
    }
    if (added.length) { st.records.push(...added); persist(uid, st); }
    return { ok: added.length > 0, added, errors };
  },
  patch(uid: string, id: string, patch: any) {
    const st = load(uid);
    const rec = st.records.find((r) => r.id === id && !r.deleted);
    if (!rec) return { ok: false, error: '记录不存在' };
    const body: any = { ...rec, ...patch, id: rec.id, createdAt: rec.createdAt };
    if (patch.amount === undefined && patch.cents !== undefined) body.amount = (Number(patch.cents) || 0) / 100;
    delete body.cents;
    const v = normalizeRecord(body, { categories: st.categories, accounts: st.accounts });
    if (!v.ok) return v;
    st.records[st.records.findIndex((r) => r.id === id)] = v.record;
    rememberCustomLookups(st, v.record);
    persist(uid, st);
    return { ok: true, record: v.record, warnings: v.warnings };
  },
  remove(uid: string, id: string) {
    const st = load(uid);
    const rec = st.records.find((r) => r.id === id && !r.deleted);
    if (!rec) return { ok: false, error: '记录不存在' };
    rec.deleted = 1; rec.deletedAt = Date.now();
    persist(uid, st);
    return { ok: true };
  },
  restore(uid: string, id: string) {
    const st = load(uid);
    const rec = st.records.find((r) => r.id === id);
    if (!rec) return { ok: false, error: '记录不存在' };
    rec.deleted = 0; delete rec.deletedAt;
    persist(uid, st);
    return { ok: true };
  },
  trash(uid: string) {
    const st = load(uid);
    return { items: st.records.filter((r) => r.deleted) };
  },
  purge(uid: string) {
    const st = load(uid);
    const before = st.records.length;
    st.records = st.records.filter((r) => !r.deleted);
    persist(uid, st);
    return { ok: true, purged: before - st.records.length };
  },
  report(uid: string, opts: Record<string, unknown> = {}) {
    const st = load(uid);
    const rep = buildReport(st.records, st, opts as any);
    return { report: rep, digest: reportDigest(rep), rev: st.rev };
  },
  balances(uid: string) {
    const st = load(uid);
    return { items: accountBalances(st.records, st.accounts) };
  },
  setCategories(uid: string, list: any[]) {
    const st = load(uid);
    st.categories = uniqBy((Array.isArray(list) ? list : []).map(normCategory).filter(Boolean), 'name');
    persist(uid, st);
    return { ok: true, categories: st.categories };
  },
  setAccounts(uid: string, list: any[]) {
    const st = load(uid);
    st.accounts = uniqBy((Array.isArray(list) ? list : []).map(normAccount).filter(Boolean), 'name');
    persist(uid, st);
    return { ok: true, accounts: st.accounts };
  },
  setBudgets(uid: string, b: any) {
    const st = load(uid);
    st.budgets = normalizeBudgets(b) as Record<string, unknown>;
    persist(uid, st);
    return { ok: true, budgets: st.budgets };
  },
  setSettings(uid: string, s: any) {
    const st = load(uid);
    st.settings = Object.assign({}, st.settings, s || {});
    persist(uid, st);
    return { ok: true, settings: st.settings };
  },
  parse(uid: string, text: string) {
    const st = load(uid);
    const opts = { categories: st.categories, accounts: st.accounts, now: Date.now() };
    const multi = parseMulti(text, opts) as any;
    if (multi && multi.length > 1) return { items: multi };
    return { items: [parseOne(text, opts)].filter(Boolean) };
  },
  // 账单导入 · 预览：解析 CSV 文本为草稿（含自动分类/账户猜测 + 与现有记录的去重预判），不落库。
  importPreview(uid: string, input: { text?: string; platform?: string; columnMap?: Record<string, string> } = {}) {
    const st = load(uid);
    const r = parseBill(String(input.text || ''), {
      platform: input.platform, columnMap: input.columnMap || {},
      categories: st.categories, accounts: st.accounts,
    });
    if (!r.ok) return r;
    const existing = new Set(st.records.map((x) => x.id));
    const seen = new Set<string>();
    const records = (r.records || []).filter((d: any) => {
      if (existing.has(d.key) || seen.has(d.key)) return false; // 已入库或本文件内重复
      seen.add(d.key);
      return true;
    });
    const dup = (r.records || []).length - records.length;
    return {
      ok: true,
      detectedPlatform: r.detectedPlatform,
      headers: r.headers,
      records,
      skipped: r.skipped,
      dupSkipped: dup,
      totalParsed: (r.records || []).length,
    };
  },
  // 账单导入 · 落库：接收（用户可能改过分类的）草稿，按 key 二次去重后批量写入。
  importCommit(uid: string, items: any[] = []) {
    const st = load(uid);
    const existing = new Set(st.records.map((x) => x.id));
    const raws: any[] = [];
    let dup = 0;
    for (const d of items) {
      const key = d.key || d.id;
      if (!key) continue;
      if (existing.has(key)) { dup++; continue; }
      existing.add(key);
      raws.push(draftToRaw({ ...d, key }));
    }
    const added: any[] = [];
    const errors: any[] = [];
    for (let i = 0; i < raws.length; i++) {
      const v = normalizeRecord(raws[i], { categories: st.categories, accounts: st.accounts, now: Date.now() });
      if (v.ok) added.push(v.record); else errors.push({ index: i, error: v.error });
    }
    if (added.length) { st.records.push(...added); persist(uid, st); }
    return { ok: true, added: added.length, dupSkipped: dup, errors, total: st.records.filter((r) => !r.deleted).length };
  },
  dueReminders(uid: string, now: number) {
    const st = load(uid);
    return dueReminders(st, now);
  },
  // 支付宝官方商家账单：配置读写（应用私钥只存不回传）+ 拉取导入。
  getAlipayConfig(uid: string) {
    const st = load(uid);
    const a = (st.settings as any)?.alipay || {};
    return { ok: true, appId: a.appId || '', alipayPublicKey: a.alipayPublicKey || '', hasPrivateKey: !!a.privateKey, configured: !!(a.appId && a.privateKey) };
  },
  setAlipayConfig(uid: string, cfg: { appId?: string; privateKey?: string; alipayPublicKey?: string }) {
    const st = load(uid);
    const prev = (st.settings as any)?.alipay || {};
    const next = {
      appId: cfg.appId !== undefined ? String(cfg.appId).trim() : prev.appId || '',
      alipayPublicKey: cfg.alipayPublicKey !== undefined ? String(cfg.alipayPublicKey).trim() : prev.alipayPublicKey || '',
      // 私钥留空表示「不改」，传了新值才覆盖（避免保存公钥时误清私钥）
      privateKey: cfg.privateKey ? String(cfg.privateKey).trim() : prev.privateKey || '',
    };
    st.settings = Object.assign({}, st.settings, { alipay: next });
    persist(uid, st);
    return { ok: true, configured: !!(next.appId && next.privateKey) };
  },
  async alipaySync(uid: string, opts: { billType?: string; billDate?: string } = {}) {
    const st = load(uid);
    const a = (st.settings as any)?.alipay || {};
    if (!a.appId || !a.privateKey) return { ok: false, error: '未配置支付宝 AppID / 应用私钥' };
    const billType = String(opts.billType || 'signcustomer');
    const billDate = String(opts.billDate || '');
    if (!billDate) return { ok: false, error: '请选择账单日期（日 yyyy-MM-dd 或月 yyyy-MM）' };
    const cfg: AlipayConfig = { appId: a.appId, privateKey: a.privateKey, alipayPublicKey: a.alipayPublicKey };
    const q = await queryBillDownloadUrl(cfg, { billType, billDate });
    if (!q.ok || !q.downloadUrl) return { ok: false, error: q.subMsg || q.msg || '获取账单下载地址失败', code: q.code };
    let files: { name: string; text: string }[];
    try { files = await downloadBillCsvs(q.downloadUrl); } catch (e) { return { ok: false, error: e instanceof Error ? e.message : String(e) }; }
    // 逐个 CSV 解析 → 汇总草稿（跳过「汇总」类文件，只要明细）
    const drafts: any[] = [];
    const skipped: any[] = [];
    for (const f of files) {
      if (/汇总|合计/.test(f.name)) continue;
      const p = parseBill(f.text, { platform: 'alipay', categories: st.categories, accounts: st.accounts });
      if (p.ok) { drafts.push(...p.records); skipped.push(...(p.skipped || [])); }
    }
    const existing = new Set(st.records.map((x) => x.id));
    const seen = new Set<string>();
    const raws: any[] = [];
    let dup = 0;
    for (const d of drafts) {
      if (existing.has(d.key) || seen.has(d.key)) { dup++; continue; }
      seen.add(d.key);
      raws.push(draftToRaw(d));
    }
    const added: any[] = [];
    const errors: any[] = [];
    for (let i = 0; i < raws.length; i++) {
      const v = normalizeRecord(raws[i], { categories: st.categories, accounts: st.accounts, now: Date.now() });
      if (v.ok) added.push(v.record); else errors.push({ index: i, error: v.error });
    }
    if (added.length) { st.records.push(...added); persist(uid, st); }
    return {
      ok: true,
      added: added.length, dupSkipped: dup,
      skipped: skipped.length, errors: errors.length,
      files: files.map((f) => f.name),
      total: st.records.filter((r) => !r.deleted).length,
    };
  },
  // 微信支付官方商户账单（APIv3）：资金账单/交易账单。API私钥只存不回传。
  getWechatConfig(uid: string) {
    const st = load(uid);
    const w = (st.settings as any)?.wechat || {};
    return { ok: true, mchId: w.mchId || '', serialNo: w.serialNo || '', hasPrivateKey: !!w.apiPrivateKey, configured: !!(w.mchId && w.serialNo && w.apiPrivateKey) };
  },
  setWechatConfig(uid: string, cfg: { mchId?: string; serialNo?: string; apiPrivateKey?: string }) {
    const st = load(uid);
    const prev = (st.settings as any)?.wechat || {};
    const next = {
      mchId: cfg.mchId !== undefined ? String(cfg.mchId).trim() : prev.mchId || '',
      serialNo: cfg.serialNo !== undefined ? String(cfg.serialNo).trim() : prev.serialNo || '',
      apiPrivateKey: cfg.apiPrivateKey ? String(cfg.apiPrivateKey).trim() : prev.apiPrivateKey || '',
    };
    st.settings = Object.assign({}, st.settings, { wechat: next });
    persist(uid, st);
    return { ok: true, configured: !!(next.mchId && next.serialNo && next.apiPrivateKey) };
  },
  async wechatSync(uid: string, opts: { kind?: string; billDate?: string } = {}) {
    const st = load(uid);
    const w = (st.settings as any)?.wechat || {};
    if (!w.mchId || !w.serialNo || !w.apiPrivateKey) return { ok: false, error: '未配置微信支付商户号 / 证书序列号 / API私钥' };
    const kind = (opts.kind === 'trade' ? 'trade' : 'fund') as 'fund' | 'trade';
    const billDate = String(opts.billDate || '');
    if (!billDate) return { ok: false, error: '请选择账单日期（yyyy-MM-dd，仅支持近3个月）' };
    const cfg: WechatConfig = { mchId: w.mchId, serialNo: w.serialNo, apiPrivateKey: w.apiPrivateKey };
    const q = await queryWechatBillUrl(cfg, kind, billDate);
    if (!q.ok || !q.downloadUrl) return { ok: false, error: q.error || '获取账单下载地址失败' };
    let text: string;
    try { text = await downloadWechatBill(cfg, q.downloadUrl, q.hashValue); } catch (e) { return { ok: false, error: e instanceof Error ? e.message : String(e) }; }
    const p = parseBill(text, { platform: 'wechat', categories: st.categories, accounts: st.accounts });
    if (!p.ok) return { ok: false, error: p.error || '账单解析失败', needsMapping: p.needsMapping, headers: p.headers };
    const res = commitDrafts(st, p.records);
    if (res.added.length) persist(uid, st);
    return { ok: true, added: res.added.length, dupSkipped: res.dup, skipped: (p.skipped || []).length, errors: res.errors.length, total: st.records.filter((r) => !r.deleted).length };
  },
  // 淘宝开放平台 TOP：卖家已卖出订单（店铺收入）。app_secret/session 只存不回传。
  getTaobaoConfig(uid: string) {
    const st = load(uid);
    const t = (st.settings as any)?.taobao || {};
    return { ok: true, appKey: t.appKey || '', hasSecret: !!t.appSecret, hasSession: !!t.session, configured: !!(t.appKey && t.appSecret && t.session) };
  },
  setTaobaoConfig(uid: string, cfg: { appKey?: string; appSecret?: string; session?: string }) {
    const st = load(uid);
    const prev = (st.settings as any)?.taobao || {};
    const next = {
      appKey: cfg.appKey !== undefined ? String(cfg.appKey).trim() : prev.appKey || '',
      appSecret: cfg.appSecret ? String(cfg.appSecret).trim() : prev.appSecret || '',
      session: cfg.session ? String(cfg.session).trim() : prev.session || '',
    };
    st.settings = Object.assign({}, st.settings, { taobao: next });
    persist(uid, st);
    return { ok: true, configured: !!(next.appKey && next.appSecret && next.session) };
  },
  async taobaoSync(uid: string, opts: { from?: string; to?: string; max?: number } = {}) {
    const st = load(uid);
    const t = (st.settings as any)?.taobao || {};
    if (!t.appKey || !t.appSecret || !t.session) return { ok: false, error: '未配置淘宝 app_key / app_secret / session' };
    const from = String(opts.from || ''); const to = String(opts.to || '');
    if (!from || !to) return { ok: false, error: '请选择起止日期（yyyy-MM-dd）' };
    const cfg: TaobaoConfig = { appKey: t.appKey, appSecret: t.appSecret, session: t.session };
    const r = await fetchTaobaoTrades(cfg, `${from} 00:00:00`, `${to} 23:59:59`, { max: opts.max });
    if (!r.ok) return { ok: false, error: r.error || '淘宝接口调用失败' };
    const res = commitDrafts(st, r.records);
    if (res.added.length) persist(uid, st);
    return { ok: true, added: res.added.length, dupSkipped: res.dup, errors: res.errors.length, fetched: r.records.length, total: st.records.filter((x) => !x.deleted).length };
  },
  yuan(cents: number) { return fromCents(cents); },
};

export type { LedgerState };
