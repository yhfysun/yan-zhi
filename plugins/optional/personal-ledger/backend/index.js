// 随手记 · 后端（离线个人账本）
//
// ★ 四条硬规矩（改之前先读）：
//   ① **零联网、零大模型**：本文件只 import node:crypto 与 ../shared/*.js。
//      记账/报表/预算/导入导出全在本地算完。断网必须照常工作——这是「离线 + 免费」的承重墙。
//   ② **不碰主库**：持久化一律 ctx.storage（宿主按插件 id 隔离）。不建表、不写别人目录。
//   ③ **金额用「分」整数**：所有持久化与聚合都走 shared/model.js 的 cents 口径，
//      入口处 normalizeRecord 收口，出口处 fromCents/fmtYuan 展示。浮点只做最后一步。
//   ④ **写操作可撤销**：删除默认软删（deleted=true），带 restore；批量导入先 dryRun 预览。
//      记错账的代价必须接近于零，否则用户不敢用。
//
// 结构：records 与 meta 分键存 —— 记一笔只重写 records，不会因为账本变大而每次全量重写配置。
import { randomUUID } from 'node:crypto';

import {
  SCHEMA_VERSION, BASE_CURRENCY, TYPES, DEFAULT_CATEGORIES, DEFAULT_ACCOUNTS,
  normalizeRecord, tidyRecord, filterRecords, sortRecords, summarize,
  buildReport, reportDigest, toCSV, parseCSV, dueReminders,
  monthKey, dayKey, accountBalances, usedAccounts, normalizeBudgets, budgetStatus,
} from '../shared/model.js';
import { parseOne, parseMulti, toRecord } from '../shared/parse.js';

/** 记录条数上限：超出后拒绝新增并提示清理（防止无限膨胀把键值存储撑爆） */
const MAX_RECORDS = 50000;
/** 导入单次上限 */
const MAX_IMPORT = 5000;

let ctxRef = null;
let storage = null;
/** 内存态缓存：{ records[], categories, accounts, budgets, settings, remindLog } */
let cache = null;
let revRef = 0;

function log(...args) {
  if (ctxRef && typeof ctxRef.log === 'function') ctxRef.log(...args);
}

/* ---------------- 装载 / 落盘 ---------------- */

function normCategory(c) {
  if (!c || typeof c !== 'object') return null;
  const name = String(c.name || '').trim().slice(0, 24);
  if (!name) return null;
  const kind = c.kind === 'income' ? 'income' : 'expense';
  const keywords = Array.isArray(c.keywords)
    ? c.keywords.map((k) => String(k).trim()).filter(Boolean).slice(0, 40)
    : [];
  return { name, kind, color: String(c.color || '#64748b').slice(0, 24), keywords };
}

function normAccount(a) {
  if (!a || typeof a !== 'object') return null;
  const name = String(a.name || '').trim().slice(0, 24);
  if (!name) return null;
  return { name, kind: String(a.kind || 'other').slice(0, 16), initial: a.initial === undefined ? 0 : Number(a.initial) || 0 };
}

async function ensure() {
  if (cache) return cache;
  let meta = null;
  let records = null;
  try {
    meta = await storage.get('meta');
    records = await storage.get('records');
  } catch (e) {
    log('读取存储失败，按空账本启动：', e instanceof Error ? e.message : String(e));
  }
  const m = meta && typeof meta === 'object' ? meta : {};
  cache = {
    schema: Number(m.schema) || 0,
    categories: uniqBy((Array.isArray(m.categories) ? m.categories : []).map(normCategory).filter(Boolean), 'name'),
    accounts: uniqBy((Array.isArray(m.accounts) ? m.accounts : []).map(normAccount).filter(Boolean), 'name'),
    budgets: normalizeBudgets(m.budgets),
    settings: Object.assign({ budgetWarn: 0.8, staleDays: 5, monthlyReview: true, currency: BASE_CURRENCY }, m.settings || {}),
    remindLog: Array.isArray(m.remindLog) ? m.remindLog.map(String).slice(-500) : [],
    records: Array.isArray(records) ? records.map(tidyRecord).filter(Boolean) : [],
  };
  if (!cache.categories.length) cache.categories = DEFAULT_CATEGORIES.map((c) => ({ ...c }));
  if (!cache.accounts.length) cache.accounts = DEFAULT_ACCOUNTS.map((a) => ({ ...a }));
  // 一次性迁移：结构版本变化时补齐默认分类/账户里用户还没有的项（不覆盖已有、不动记录）
  if (cache.schema !== SCHEMA_VERSION) {
    cache.categories = mergeDefaults(cache.categories, DEFAULT_CATEGORIES);
    cache.accounts = mergeDefaults(cache.accounts, DEFAULT_ACCOUNTS);
    cache.schema = SCHEMA_VERSION;
    await saveMeta();
  }
  revRef = Number((await storage.get('rev')) || 0) || 0;
  return cache;
}

function mergeDefaults(cur, defs) {
  const out = cur.slice();
  for (const d of defs) if (!out.some((x) => x.name === d.name)) out.push({ ...d });
  return out;
}

function uniqBy(arr, key) {
  const seen = new Set();
  const out = [];
  for (const x of arr) {
    if (!x || seen.has(x[key])) continue;
    seen.add(x[key]);
    out.push(x);
  }
  return out;
}

async function bump() {
  revRef += 1;
  try { await storage.set('rev', revRef); } catch { /* 只影响推送时效，不阻断写入 */ }
}

async function saveRecords() {
  await storage.set('records', cache.records);
  await bump();
}

async function saveMeta() {
  await storage.set('meta', {
    schema: SCHEMA_VERSION,
    categories: cache.categories,
    accounts: cache.accounts,
    budgets: cache.budgets,
    settings: cache.settings,
    remindLog: cache.remindLog,
  });
  await bump();
}

/* ---------------- 领域操作（路由与工具共用同一套，口径不分叉） ---------------- */

async function addRecord(raw, opts) {
  const st = await ensure();
  if (st.records.length >= MAX_RECORDS) {
    return { ok: false, error: `账本已达 ${MAX_RECORDS} 条上限，请先删除或导出后清理` };
  }
  const v = normalizeRecord(raw, {
    categories: st.categories,
    accounts: st.accounts,
    now: (opts && opts.now) || Date.now(),
  });
  if (!v.ok) return v;
  st.records.push(v.record);
  await saveRecords();
  return { ok: true, record: v.record, warnings: v.warnings, total: st.records.length };
}

async function addMany(raws, opts) {
  const added = [];
  const errors = [];
  for (let i = 0; i < (raws || []).length; i++) {
    const r = await addRecord(raws[i], opts);
    if (r.ok) added.push(r.record); else errors.push({ index: i, error: r.error, input: raws[i] });
  }
  return { ok: added.length > 0, added, errors };
}

async function updateRecord(id, patch) {
  const st = await ensure();
  const rec = st.records.find((r) => r.id === id && !r.deleted);
  if (!rec) return { ok: false, error: '记录不存在' };
  const before = { ...rec };
  const next = normalizeRecord(
    Object.assign({}, rec, {
      amount: patch.amount !== undefined ? patch.amount : undefined,
      cents: patch.amount !== undefined ? undefined : rec.cents,
      type: patch.type || rec.type,
      category: patch.category !== undefined ? patch.category : rec.category,
      account: patch.account !== undefined ? patch.account : rec.account,
      toAccount: patch.toAccount !== undefined ? patch.toAccount : rec.toAccount,
      note: patch.note !== undefined ? patch.note : rec.note,
      tags: patch.tags !== undefined ? patch.tags : rec.tags,
      ts: patch.ts || rec.ts,
      id: rec.id,
      createdAt: rec.createdAt,
      source: rec.source,
    }),
    { categories: st.categories, accounts: st.accounts },
  );
  if (!next.ok) return next;
  const idx = st.records.findIndex((r) => r.id === id);
  st.records[idx] = next.record;
  await saveRecords();
  return { ok: true, record: next.record, before, warnings: next.warnings };
}

/** 改金额要单独处理：normalizeRecord 只吃「元」，这里把 cents 还原成元再交给它 */
async function patchRecord(id, patch) {
  const st = await ensure();
  const rec = st.records.find((r) => r.id === id && !r.deleted);
  if (!rec) return { ok: false, error: '记录不存在' };
  const body = { ...patch };
  if (body.amount === undefined && (body.cents !== undefined || patch.cents !== undefined)) {
    body.amount = (Number(body.cents) || 0) / 100;
    delete body.cents;
  }
  return updateRecord(id, body);
}

async function deleteRecords(ids, hard) {
  const st = await ensure();
  const set = new Set((ids || []).map(String));
  let n = 0;
  const snapshot = [];
  if (hard) {
    const before = st.records.length;
    for (const r of st.records) if (set.has(r.id)) snapshot.push(r.id);
    st.records = st.records.filter((r) => !set.has(r.id));
    n = before - st.records.length;
  } else {
    for (const r of st.records) {
      if (!set.has(r.id) || r.deleted) continue;
      r.deleted = true;
      snapshot.push(r.id);
      n += 1;
    }
  }
  if (n) await saveRecords();
  return { ok: true, affected: n, ids: snapshot, hard: !!hard, restorable: !hard };
}

async function restoreRecords(ids) {
  const st = await ensure();
  const set = new Set((ids || []).map(String));
  let n = 0;
  for (const r of st.records) if (set.has(r.id) && r.deleted) { r.deleted = false; n += 1; }
  if (n) await saveRecords();
  return { ok: true, restored: n };
}

function queryRecords(filter) {
  const st = cache;
  const list = sortRecords(filterRecords(st.records, filter || {}), 'desc');
  const limit = Math.min(Math.max(Number((filter || {}).limit) || 0, 0), 2000);
  return {
    records: limit ? list.slice(0, limit) : list,
    total: list.length,
    summary: summarize(list),
  };
}

function reportFor(month, opts) {
  const st = cache;
  const report = buildReport(st.records, { categories: st.categories, accounts: st.accounts, budgets: st.budgets }, Object.assign({ now: Date.now() }, opts || {}, {
    month: month || (opts && opts.month) || monthKey(Date.now()),
  }));
  return { report, digest: reportDigest(report) };
}

async function scanReminders(now) {
  const st = await ensure();
  const { items, remindLog } = dueReminders(
    { records: st.records, budgets: st.budgets, settings: st.settings, remindLog: st.remindLog },
    now || Date.now(),
  );
  if (items.length || remindLog.length !== st.remindLog.length) {
    st.remindLog = remindLog;
    await saveMeta();
  }
  return items;
}

/* ---------------- 工具（给宿主 agent 用；对话式记账 = L1 增强，与面板同一套领域函数） ---------------- */

function textResult(obj) {
  return { content: [{ type: 'text', text: JSON.stringify(obj) }] };
}

/** 自然语言 → 记录：本地规则优先，规则不够才认模型直给的字段 */
async function resolveInput(args) {
  const a = args || {};
  const st = await ensure();
  if (a.text && a.amount === undefined) {
    const parsed = parseOne(a.text, { categories: st.categories, accounts: st.accounts });
    if (!parsed.ok) return { ok: false, error: parsed.hint, parsed };
    const rec = toRecord(parsed, { categories: st.categories, accounts: st.accounts });
    if (!rec.ok) return { ok: false, error: rec.error };
    return { ok: true, raw: rec.record, warnings: rec.warnings, via: 'rule' };
  }
  return { ok: true, raw: a, warnings: [], via: 'fields' };
}

async function toolAdd(args) {
  const r = await resolveInput(args);
  if (!r.ok) return { ok: false, error: r.error };
  const out = await addRecord(r.raw, {});
  if (!out.ok) return out;
  const rec = out.record;
  return {
    ok: true,
    message: `已记录：${{ expense: '支出', income: '收入', transfer: '转账' }[rec.type]} ${rec.type === 'income' ? '+' : ''}${(rec.cents / 100).toFixed(2)} 元 · ${rec.category} · ${rec.account}${rec.toAccount ? '→' + rec.toAccount : ''} · ${rec.day}${rec.note ? '（' + rec.note + '）' : ''}`,
    record: { id: rec.id, type: rec.type, amount: rec.cents / 100, category: rec.category, account: rec.account, toAccount: rec.toAccount, note: rec.note, day: rec.day },
    warnings: r.warnings.concat(out.warnings || []),
    hint: '记错可说「撤销这笔」或「把刚才那笔改成…」',
  };
}

async function toolList(args) {
  const a = args || {};
  const q = queryRecords({ month: a.month, from: a.from, to: a.to, type: a.type, category: a.category, account: a.account, tag: a.tag, q: a.q, limit: a.limit || 30 });
  const s = q.summary;
  return {
    ok: true,
    month: a.month || monthKey(Date.now()),
    count: q.total,
    expense: s.expense / 100,
    income: s.income / 100,
    net: s.net / 100,
    items: q.records.map((r) => ({
      id: r.id, day: r.day, type: r.type, amount: r.cents / 100,
      category: r.category, account: r.account, toAccount: r.toAccount, note: r.note, tags: r.tags,
    })),
  };
}

async function toolQuery(args) {
  const a = args || {};
  const month = a.month || monthKey(Date.now());
  const list = filterRecords(cache.records, { month: a.scope === 'all' ? null : month, type: a.type, category: a.category, account: a.account, tag: a.tag, q: a.q });
  const groupBy = a.groupBy || 'category';
  const keyFn = groupBy === 'account' ? (r) => r.account : groupBy === 'day' ? (r) => r.day : groupBy === 'month' ? (r) => r.month : (r) => r.category;
  const map = new Map();
  for (const r of list) {
    const k = keyFn(r) || '未分类';
    const cur = map.get(k) || { key: k, expense: 0, income: 0, count: 0 };
    if (r.type === 'expense') cur.expense += r.cents;
    else if (r.type === 'income') cur.income += r.cents;
    cur.count += 1;
    map.set(k, cur);
  }
  const groups = [...map.values()]
    .map((g) => ({ key: g.key, expense: g.expense / 100, income: g.income / 100, count: g.count }))
    .sort((x, y) => (y.expense + y.income) - (x.expense + x.income));
  const sum = summarize(list);
  return {
    ok: true,
    scope: a.scope === 'all' ? '全部' : month,
    groupBy,
    total: { expense: sum.expense / 100, income: sum.income / 100, net: sum.net / 100, transfer: sum.transfer / 100, count: sum.count },
    groups: groups.slice(0, Number(a.top) || 20),
    tip: a.type === 'expense' || !a.type ? '支出按分类看最直观；问余额用 ledger_report。' : '',
  };
}

async function toolReport(args) {
  const a = args || {};
  const { report, digest } = reportFor(a.month || monthKey(Date.now()));
  const slim = {
    month: report.month,
    monthLabel: report.monthLabel,
    expense: report.summary.expense / 100,
    income: report.summary.income / 100,
    net: report.summary.net / 100,
    count: report.summary.count,
    topExpenseCategories: report.expenseByCategory.slice(0, 8).map((x) => ({ category: x.key, amount: x.cents / 100, percent: x.percent })),
    topIncomeCategories: report.incomeByCategory.slice(0, 5).map((x) => ({ category: x.key, amount: x.cents / 100, percent: x.percent })),
    balances: report.balances.map((b) => ({ account: b.account, amount: b.cents / 100 })),
    budgets: report.budgets.map((b) => ({ category: b.category, limit: b.limit / 100, used: b.used / 100, percent: Math.round(b.ratio * 100), over: b.over })),
    monthOverMonth: report.bigMonthOverMonth ? Object.assign({}, report.bigMonthOverMonth, { diff: report.bigMonthOverMonth.diff / 100 }) : null,
    daily: report.daily.days.filter((d) => d.income || d.expense).map((d) => ({ day: d.day, expense: d.expense / 100, income: d.income / 100 })),
  };
  if (a.full) slim.raw = { monthly: report.monthly, byTag: report.byTag, topExpenses: report.topExpenses.map((r) => Object.assign({}, r, { amount: r.cents / 100 })) };
  return Object.assign({ ok: true, digest }, slim);
}

async function toolUpdate(args) {
  const a = args || {};
  if (!a.id) return { ok: false, error: '需要 id（先用 ledger_list 找到那笔）' };
  const out = await patchRecord(a.id, a);
  if (!out.ok) return out;
  const r = out.record;
  return { ok: true, message: `已改为：${r.day} ${r.type === 'income' ? '+' : ''}${(r.cents / 100).toFixed(2)} 元 · ${r.category} · ${r.account}`, record: { id: r.id, amount: r.cents / 100, type: r.type, category: r.category, account: r.account, note: r.note, day: r.day }, warnings: out.warnings };
}

async function toolDelete(args) {
  const a = args || {};
  const ids = a.ids || (a.id ? [a.id] : []);
  if (!ids.length) return { ok: false, error: '需要 id 或 ids' };
  if (a.hard === true && a.confirmed !== true) {
    return { ok: false, error: '彻底删除不可恢复，需要 confirmed=true（默认软删可 restore，建议不带 hard）' };
  }
  const out = await deleteRecords(ids, a.hard === true);
  if (!out.affected) return { ok: false, error: '没有匹配到记录（可能已删除）' };
  return { ok: true, message: `已${out.hard ? '彻底删除' : '删除'} ${out.affected} 笔`, affected: out.affected, restorable: out.restorable, ids: out.ids };
}

async function toolRestore(args) {
  const a = args || {};
  const ids = a.ids || (a.id ? [a.id] : []);
  if (!ids.length) return { ok: false, error: '需要 id 或 ids' };
  const out = await restoreRecords(ids);
  return out.restored ? { ok: true, message: `已恢复 ${out.restored} 笔`, restored: out.restored } : { ok: false, error: '没有可恢复的记录' };
}

const TOOLS = [
  {
    name: 'ledger_add',
    description: '记一笔个人账（支出/收入/转账）。可直接给 text 一句话（本地规则解析），或给结构化字段 amount/type/category/account/note/ts。转账需 toAccount。返回入账摘要；记错可用 ledger_delete 撤销。',
    inputSchema: {
      type: 'object',
      properties: {
        text: { type: 'string', description: '口语原句，如「中午吃饭35」「昨天工资8000」' },
        type: { type: 'string', enum: TYPES, description: '缺省 expense' },
        amount: { type: 'number', description: '金额（元，正数），如 35 或 35.5' },
        category: { type: 'string', description: '分类名，缺省按备注/文本推断' },
        account: { type: 'string', description: '账户名，缺省：支出→微信零钱 / 收入→储蓄卡' },
        toAccount: { type: 'string', description: '仅转账：对方账户' },
        note: { type: 'string', description: '备注' },
        ts: { type: 'number', description: '发生时间（毫秒时间戳），缺省现在' },
      },
    },
    execute: async (args) => textResult(await toolAdd(args || {})),
  },
  {
    name: 'ledger_list',
    description: '列记账明细（可按月份/分类/账户/类型/关键词过滤），返回金额与 id，便于后续改/删。',
    inputSchema: {
      type: 'object',
      properties: {
        month: { type: 'string', description: 'YYYY-MM，缺省当月' },
        type: { type: 'string', enum: TYPES },
        category: { type: 'string' },
        account: { type: 'string' },
        q: { type: 'string', description: '备注/分类/账户模糊匹配' },
        limit: { type: 'number', description: '最多返回条数，默认 30，上限 2000' },
      },
    },
    execute: async (args) => textResult(await toolList(args || {})),
  },
  {
    name: 'ledger_query',
    description: '聚合问答：按分类/账户/日/月分组求和，回答「这月餐饮花了多少」「哪类最费钱」。',
    inputSchema: {
      type: 'object',
      properties: {
        month: { type: 'string', description: 'YYYY-MM，缺省当月' },
        scope: { type: 'string', enum: ['month', 'all'], description: 'all = 不限月份' },
        groupBy: { type: 'string', enum: ['category', 'account', 'day', 'month'], description: '缺省 category' },
        type: { type: 'string', enum: TYPES },
        category: { type: 'string' },
        account: { type: 'string' },
        q: { type: 'string' },
        top: { type: 'number', description: '返回分组数上限，默认 20' },
      },
    },
    execute: async (args) => textResult(await toolQuery(args || {})),
  },
  {
    name: 'ledger_report',
    description: '出月度报表：收支结余、分类占比、账户余额、预算执行、环比、逐日趋势，并附一句中文摘要（digest）。回答「这个月花哪了」用它。',
    inputSchema: {
      type: 'object',
      properties: {
        month: { type: 'string', description: 'YYYY-MM，缺省当月' },
        full: { type: 'boolean', description: 'true 则附标签/最大额支出等明细' },
      },
    },
    execute: async (args) => textResult(await toolReport(args || {})),
  },
  {
    name: 'ledger_update',
    description: '修改一笔已记的账（金额/分类/账户/备注/时间）。先用 ledger_list 拿 id。',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string' },
        amount: { type: 'number' },
        type: { type: 'string', enum: TYPES },
        category: { type: 'string' },
        account: { type: 'string' },
        toAccount: { type: 'string' },
        note: { type: 'string' },
        ts: { type: 'number' },
      },
      required: ['id'],
    },
    execute: async (args) => textResult(await toolUpdate(args || {})),
  },
  {
    name: 'ledger_delete',
    description: '删除记账。默认软删（可 ledger_restore 恢复）；hard=true 需 confirmed=true。',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string' },
        ids: { type: 'array', items: { type: 'string' } },
        hard: { type: 'boolean', description: 'true = 物理删除，不可恢复' },
        confirmed: { type: 'boolean', description: 'hard 删除时必须 true' },
      },
    },
    execute: async (args) => textResult(await toolDelete(args || {})),
  },
  {
    name: 'ledger_restore',
    description: '恢复被软删的记账（撤销 ledger_delete）。',
    inputSchema: {
      type: 'object',
      properties: { id: { type: 'string' }, ids: { type: 'array', items: { type: 'string' } } },
    },
    execute: async (args) => textResult(await toolRestore(args || {})),
  },
];

/* ---------------- 路由 ---------------- */

function mountRoutes(app) {
  const ok = (res, data) => res.json({ data });
  const fail = (res, code, error) => res.status(code).json({ error });
  const wrap = (fn) => async (req, res) => {
    try { await fn(req, res); } catch (e) { fail(res, 500, e instanceof Error ? e.message : String(e)); }
  };

  app.get('/health', wrap(async (_req, res) => {
    const st = await ensure();
    ok(res, {
      id: 'personal-ledger', schema: st.schema, rev: revRef,
      records: st.records.length, online: false, modelRequired: false,
    });
  }));

  // 面板首屏：配置 + 当月概览（一次拿全，避免多次往返）
  app.get('/state', wrap(async (req, res) => {
    const st = await ensure();
    const month = String((req.query || {}).month || monthKey(Date.now()));
    const { report, digest } = reportFor(month);
    ok(res, {
      rev: revRef,
      month,
      categories: st.categories,
      accounts: st.accounts,
      usedAccounts: usedAccounts(st.records, st.accounts),
      budgets: st.budgets,
      settings: st.settings,
      totalRecords: st.records.length,
      report,
      digest,
    });
  }));

  app.get('/rev', wrap(async (_req, res) => ok(res, { rev: revRef })));

  app.get('/records', wrap(async (req, res) => {
    await ensure();
    const q = req.query || {};
    const out = queryRecords({
      month: q.month || undefined, from: q.from ? Number(q.from) : undefined, to: q.to ? Number(q.to) : undefined,
      type: q.type || undefined, category: q.category || undefined, account: q.account || undefined,
      tag: q.tag || undefined, q: q.q || undefined, includeDeleted: q.deleted === '1',
      limit: q.limit ? Number(q.limit) : 200,
    });
    ok(res, out);
  }));

  app.post('/records', wrap(async (req, res) => {
    const b = req.body || {};
    if (Array.isArray(b.records)) {
      const out = await addMany(b.records, {});
      return out.added.length ? ok(res, out) : fail(res, 400, (out.errors[0] && out.errors[0].error) || '无可写入记录');
    }
    const src = b.text && b.amount === undefined ? (await resolveInput(b)).raw : b.record || b;
    const out = await addRecord(src, {});
    return out.ok ? ok(res, out) : fail(res, 400, out.error);
  }));

  // 离线规则解析预览（面板「智能识别」按钮 / 聊天快速记账浮层都用它，零模型）
  app.post('/parse', wrap(async (req, res) => {
    const st = await ensure();
    const text = String((req.body || {}).text || '');
    const opts = { categories: st.categories, accounts: st.accounts };
    if (String((req.body || {}).mode || '') === 'multi' || /\r?\n/.test(text)) {
      const multi = parseMulti(text, opts);
      return ok(res, Object.assign({}, multi, { multi: true }));
    }
    ok(res, parseOne(text, opts));
  }));

  // 批量：粘贴账单文本 / 结构化数组，先 dryRun 预览再落库
  app.post('/records/bulk', wrap(async (req, res) => {
    const st = await ensure();
    const b = req.body || {};
    let raws = Array.isArray(b.records) ? b.records : null;
    if (!raws && b.text) {
      const multi = parseMulti(String(b.text), { categories: st.categories, accounts: st.accounts });
      raws = multi.parsed.map((p) => toRecord(p, { categories: st.categories, accounts: st.accounts }).record).filter(Boolean);
      if (!raws.length) return fail(res, 400, (multi.skipped[0] && multi.skipped[0].reason) || '没解析出任何记录');
    }
    if (!raws || !raws.length) return fail(res, 400, '需要 records 数组或 text');
    const previews = [];
    for (const r of raws) {
      const v = normalizeRecord(r, { categories: st.categories, accounts: st.accounts });
      if (v.ok) previews.push(v.record); else previews.push(null);
    }
    const valid = previews.filter(Boolean);
    if (b.dryRun === true) return ok(res, { dryRun: true, willAdd: valid.length, invalid: previews.length - valid.length, previews: valid.slice(0, 50) });
    const out = await addMany(valid, {});
    return out.added.length ? ok(res, Object.assign(out, { invalid: previews.length - valid.length })) : fail(res, 400, '写入失败');
  }));

  app.patch('/records/:id', wrap(async (req, res) => {
    const out = await patchRecord(req.params.id, req.body || {});
    return out.ok ? ok(res, out) : fail(res, 400, out.error);
  }));

  app.delete('/records/:id', wrap(async (req, res) => {
    const hard = String((req.query || {}).hard) === '1';
    const out = await deleteRecords([req.params.id], hard);
    return out.affected ? ok(res, out) : fail(res, 404, '记录不存在');
  }));

  app.post('/records/restore', wrap(async (req, res) => {
    const b = req.body || {};
    ok(res, await restoreRecords(b.ids || (b.id ? [b.id] : [])));
  }));

  app.post('/records/purge', wrap(async (_req, res) => {
    const st = await ensure();
    const before = st.records.length;
    st.records = st.records.filter((r) => !r.deleted);
    const removed = before - st.records.length;
    if (removed) await saveRecords();
    ok(res, { removed });
  }));

  // 清空账本：唯一「整库级破坏性动作」，必须带 confirmed="DELETE"，且提醒日志一并清掉
  app.post('/reset', wrap(async (req, res) => {
    const st = await ensure();
    if ((req.body || {}).confirmed !== 'DELETE') return fail(res, 400, '需要 confirmed="DELETE" 才会清空全部账本');
    const removed = st.records.length;
    st.records = [];
    st.remindLog = [];
    await saveRecords();
    await saveMeta();
    ok(res, { removed });
  }));

  app.get('/report', wrap(async (req, res) => {
    await ensure();
    const month = String((req.query || {}).month || monthKey(Date.now()));
    const { report, digest } = reportFor(month);
    ok(res, { report, digest, fmt: { yuan: (c) => c / 100 } });
  }));

  app.get('/balances', wrap(async (_req, res) => {
    const st = await ensure();
    ok(res, { balances: accountBalances(filterRecords(st.records, {}), st.accounts) });
  }));

  app.get('/budgets', wrap(async (req, res) => {
    const st = await ensure();
    const month = String((req.query || {}).month || monthKey(Date.now()));
    ok(res, { month, budgets: st.budgets, status: budgetStatus(st.records, st.budgets, month, Number(st.settings.budgetWarn) || 0.8) });
  }));

  /* 配置类：分类 / 账户 / 预算 / 设置 —— 整体覆盖，前端负责提交完整数组 */
  app.put('/categories', wrap(async (req, res) => {
    const st = await ensure();
    const list = uniqBy(((req.body || {}).categories || req.body || []).map(normCategory).filter(Boolean), 'name');
    if (!list.length) return fail(res, 400, '至少保留一个分类');
    st.categories = list;
    await saveMeta();
    ok(res, { categories: list });
  }));

  app.put('/accounts', wrap(async (req, res) => {
    const st = await ensure();
    const list = uniqBy(((req.body || {}).accounts || req.body || []).map(normAccount).filter(Boolean), 'name');
    if (!list.length) return fail(res, 400, '至少保留一个账户');
    st.accounts = list;
    await saveMeta();
    ok(res, { accounts: list });
  }));

  app.put('/budgets', wrap(async (req, res) => {
    const st = await ensure();
    st.budgets = normalizeBudgets((req.body || {}).budgets || req.body);
    await saveMeta();
    ok(res, { budgets: st.budgets, status: budgetStatus(st.records, st.budgets, monthKey(Date.now())) });
  }));

  app.put('/settings', wrap(async (req, res) => {
    const st = await ensure();
    const patch = (req.body && typeof req.body === 'object') ? req.body : {};
    st.settings = Object.assign({}, st.settings, {
      budgetWarn: clampNum(patch.budgetWarn, 0.1, 5, st.settings.budgetWarn),
      staleDays: clampInt(patch.staleDays, 1, 365, st.settings.staleDays),
      monthlyReview: patch.monthlyReview === undefined ? st.settings.monthlyReview : !!patch.monthlyReview,
      currency: String(patch.currency || st.settings.currency || BASE_CURRENCY).toUpperCase().slice(0, 8),
    });
    // 提醒阈值变了要允许重新提醒一次：清掉预算/复盘类幂等键
    if (patch.budgetWarn !== undefined || patch.staleDays !== undefined) st.remindLog = st.remindLog.filter((k) => !/^budget-|^stale-/.test(k));
    await saveMeta();
    ok(res, { settings: st.settings });
  }));

  /* 导出 / 导入（离线迁移的兜底通道：换机不靠云） */
  app.get('/export.csv', wrap(async (req, res) => {
    await ensure();
    const q = req.query || {};
    const filter = { month: q.month || undefined, type: q.type || undefined, account: q.account || undefined, category: q.category || undefined };
    const csv = toCSV(cache.records, { filter });
    const name = `ledger-${q.month || 'all'}.csv`;
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${name}"`);
    // BOM：Excel 打开 UTF-8 中文不乱码
    res.send('' + csv);
  }));

  app.get('/export.json', wrap(async (req, res) => {
    const st = await ensure();
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="ledger-backup.json"');
    res.json({ app: 'personal-ledger', schema: SCHEMA_VERSION, exportedAt: Date.now(), records: st.records, categories: st.categories, accounts: st.accounts, budgets: st.budgets, settings: st.settings });
  }));

  app.post('/import', wrap(async (req, res) => {
    const st = await ensure();
    const b = req.body || {};
    let parsed;
    if (Array.isArray(b.records)) {
      parsed = { ok: true, records: b.records, errors: [] };
    } else if (typeof b.csv === 'string') {
      parsed = parseCSV(b.csv, { categories: st.categories, accounts: st.accounts });
    } else if (b.json && Array.isArray(b.json.records)) {
      parsed = { ok: true, records: b.json.records, errors: [] };
    } else {
      return fail(res, 400, '需要 csv 字符串、records 数组或 json 备份对象');
    }
    if (!parsed.ok) return fail(res, 400, parsed.error);
    if (parsed.records.length > MAX_IMPORT) return fail(res, 400, `单次最多导入 ${MAX_IMPORT} 条`);
    const norm = [];
    const errors = (parsed.errors || []).slice();
    for (let i = 0; i < parsed.records.length; i++) {
      const v = normalizeRecord(Object.assign({ source: 'import' }, parsed.records[i]), { categories: st.categories, accounts: st.accounts });
      if (v.ok) norm.push(v.record); else errors.push({ line: i + 1, error: v.error });
    }
    // 去重键按**分钟**分桶：CSV 导出只有到秒的时间列，回读必然丢毫秒；
    // 同账户+同类型+同金额落在同一分钟，重复导入的可能性远高于「真实的两笔」。
    const dupKey = (r) => `${Math.floor(r.ts / 60000)}|${r.cents}|${r.account}|${r.type}`;
    const seen = new Set(st.records.map(dupKey));
    const fresh = norm.filter((r) => !seen.has(dupKey(r)));
    if (b.dryRun === true) {
      return ok(res, { dryRun: true, parsed: norm.length, willAdd: fresh.length, duplicated: norm.length - fresh.length, errors: errors.slice(0, 20) });
    }
    const out = await addMany(fresh, {});
    ok(res, { added: out.added.length, duplicated: norm.length - fresh.length, errors: errors.slice(0, 20) });
  }));

  /* 提醒通道（宿主按 manifest.contributes.reminders.path 轮询） */
  app.post('/reminders/scan', wrap(async (_req, res) => {
    const items = await scanReminders();
    ok(res, { queued: items.length, items });
  }));

  app.post('/reminders/drain', wrap(async (_req, res) => {
    const items = await scanReminders();
    // 取走即视为已送达：dueReminders 内部用 remindLog 幂等，同一条不会重复弹
    ok(res, { items: items.map((it) => ({ key: it.key, level: it.level, title: it.title, text: it.body, at: Date.now() })) });
  }));

  /* P1 增强入口：识图/通知文本自动记 —— 先落「待确认」，绝不静默入账。
     识别本身由宿主模型完成（调用方把已识别字段传进来），插件不联网。 */
  app.post('/pending', wrap(async (req, res) => {
    const st = await ensure();
    const b = req.body || {};
    const list = Array.isArray(b.items) ? b.items : [b.record || b];
    const previews = [];
    for (const raw of list) {
      const v = normalizeRecord(Object.assign({}, raw, { source: String(raw.source || 'screenshot') }), { categories: st.categories, accounts: st.accounts });
      if (v.ok) previews.push({ pendingId: randomUUID(), record: v.record, warnings: v.warnings });
    }
    if (!previews.length) return fail(res, 400, '没有可确认的记录');
    const pend = ((await storage.get('pending')) || []).concat(previews).slice(-50);
    await storage.set('pending', pend);
    ok(res, { items: previews, count: previews.length });
  }));

  app.get('/pending', wrap(async (_req, res) => ok(res, { items: (await storage.get('pending')) || [] })));

  app.post('/pending/confirm', wrap(async (req, res) => {
    const b = req.body || {};
    const pend = (await storage.get('pending')) || [];
    const ids = new Set(b.ids || (b.id ? [b.id] : []));
    const take = ids.size ? pend.filter((p) => ids.has(p.pendingId)) : pend;
    const rest = ids.size ? pend.filter((p) => !ids.has(p.pendingId)) : [];
    const out = await addMany(take.map((p) => p.record), {});
    await storage.set('pending', rest);
    ok(res, { added: out.added.length, errors: out.errors });
  }));

  app.post('/pending/discard', wrap(async (req, res) => {
    const b = req.body || {};
    const pend = (await storage.get('pending')) || [];
    const ids = new Set(b.ids || (b.id ? [b.id] : []));
    const rest = ids.size ? pend.filter((p) => !ids.has(p.pendingId)) : [];
    await storage.set('pending', rest);
    ok(res, { discarded: pend.length - rest.length });
  }));
}

function clampNum(v, min, max, dflt) {
  const n = Number(v);
  if (!Number.isFinite(n)) return dflt;
  return Math.min(Math.max(n, min), max);
}
function clampInt(v, min, max, dflt) {
  const n = Math.round(Number(v));
  if (!Number.isFinite(n)) return dflt;
  return Math.min(Math.max(n, min), max);
}

/* ---------------- 生命周期 ---------------- */

export const personalLedgerModule = {
  id: 'personal-ledger',

  activate(ctx) {
    ctxRef = ctx;
    storage = ctx.storage;
    cache = null;
    revRef = 0;
    if (typeof ctx.registerTool === 'function') {
      for (const t of TOOLS) ctx.registerTool(t);
    }
    if (typeof ctx.registerBackendRoute === 'function') {
      ctx.registerBackendRoute(mountRoutes);
    }
    ensure().then(() => log(`personal-ledger 已激活（${cache.records.length} 笔，离线内核）`)).catch((e) => log('激活异常：', e instanceof Error ? e.message : String(e)));
  },

  deactivate() {
    cache = null;
    storage = null;
    ctxRef = null;
  },
};

export default personalLedgerModule;

/* 便于单测直接驱动领域层 */
export { TOOLS, mountRoutes, ensure, addRecord, queryRecords, reportFor, scanReminders };
export { dayKey, monthKey };
