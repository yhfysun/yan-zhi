// 随手记 · 数据内核（纯函数、零依赖、零联网、零大模型）
//
// ★ 三条硬规矩（改之前先读）：
//   ① 本文件**不得 import 任何外部包**、不得用 node: 内置模块。
//      可选插件是原样拷进 builtin 的（build-plugins.mjs 不走 esbuild），
//      且要在浏览器端 panel.mjs 直接复用同一份聚合逻辑 → 必须是纯 ESM + 纯 JS。
//   ② 金额一律用「分」做整数运算（toCents / fromCents），杜绝 0.1+0.2 浮点误差。
//      账本类产品一旦算错分，用户信任归零。
//   ③ 一切聚合都只吃「已校验的记录数组」，不碰存储、不碰 HTTP。存储在后端 ctx.storage。
//
// 这一层是「离线 + 免费」卖点的承重墙：断网、没模型，记账与报表全靠它。

/** 数据结构版本：结构变了就 +1，后端 ensureState 据此一次性迁移 */
export const SCHEMA_VERSION = 1;

export const TYPES = ['expense', 'income', 'transfer'];
export const BASE_CURRENCY = 'CNY';

/** 默认分类（对齐文章两款 App 的常用类目，可增删） */
export const DEFAULT_CATEGORIES = [
  { name: '餐饮', kind: 'expense', color: '#f97316', keywords: ['吃饭', '午饭', '晚饭', '早饭', '早餐', '午餐', '晚餐', '外卖', '奶茶', '咖啡', '水果', '零食', '请客'] },
  { name: '交通', kind: 'expense', color: '#0ea5e9', keywords: ['打车', '地铁', '公交', '加油', '停车', '高铁', '机票', '火车', '出租车', '共享单车'] },
  { name: '购物', kind: 'expense', color: '#a855f7', keywords: ['买', '购物', '衣服', '鞋', '数码', '家电', '日用', '超市'] },
  { name: '居住', kind: 'expense', color: '#16a34a', keywords: ['房租', '水电', '物业', '燃气', '宽带', '房贷'] },
  { name: '娱乐', kind: 'expense', color: '#ec4899', keywords: ['电影', '游戏', '唱', '旅游', '演出', '会员', 'KTV'] },
  { name: '医疗', kind: 'expense', color: '#ef4444', keywords: ['药', '看病', '医院', '体检', '牙'] },
  { name: '教育', kind: 'expense', color: '#6366f1', keywords: ['课', '书', '学费', '培训', '考试'] },
  { name: '人情', kind: 'expense', color: '#d946ef', keywords: ['红包', '礼', '随份子', '给妈', '给爸', '转账给'] },
  { name: '其他', kind: 'expense', color: '#64748b', keywords: [] },
  { name: '工资', kind: 'income', color: '#059669', keywords: ['工资', '薪水', '发薪', '月薪', '到账'] },
  { name: '奖金', kind: 'income', color: '#14b8a6', keywords: ['奖金', '年终奖', '绩效', '提成'] },
  { name: '理财', kind: 'income', color: '#3b82f6', keywords: ['利息', '收益', '理财', '分红', '基金'] },
  { name: '兼职', kind: 'income', color: '#84cc16', keywords: ['兼职', '外快', '私活', '稿费'] },
  { name: '其他收入', kind: 'income', color: '#94a3b8', keywords: [] },
];

/** 默认账户 */
export const DEFAULT_ACCOUNTS = [
  { name: '现金', kind: 'cash', initial: 0 },
  { name: '微信零钱', kind: 'wallet', initial: 0 },
  { name: '支付宝', kind: 'wallet', initial: 0 },
  { name: '储蓄卡', kind: 'bank', initial: 0 },
  { name: '信用卡', kind: 'credit', initial: 0 },
];

/* ---------------- 金额：分整数运算 ---------------- */

/** 元 → 分（四舍五入到整分）。非法返回 null。 */
export function toCents(v) {
  if (typeof v === 'number') {
    if (!Number.isFinite(v)) return null;
    return Math.round(v * 100);
  }
  if (typeof v === 'string') {
    const s = v.trim().replace(/,/g, '').replace(/^[¥￥$]\s*/, '');
    if (s === '') return null;
    if (!/^-?\d+(\.\d+)?$/.test(s)) return null;
    const n = Number(s);
    return Number.isFinite(n) ? Math.round(n * 100) : null;
  }
  return null;
}

/** 分 → 元（number，两位精度还原） */
export function fromCents(cents) {
  return (Number.isFinite(cents) ? cents : 0) / 100;
}

/** 分 → 展示字符串，如 -1234.5 → "1,234.50" */
export function fmtYuan(cents) {
  const neg = cents < 0;
  const abs = Math.abs(Math.round(Number(cents) || 0));
  const s = (abs / 100).toFixed(2);
  const [i, d] = s.split('.');
  return (neg ? '-' : '') + i.replace(/\B(?=(\d{3})+(?!\d))/g, ',') + '.' + d;
}

/* ---------------- 时间 ---------------- */

/** 本地时间（不是 UTC）：账本按用户日历日，跨时区不能用 UTC 日界 */
function dOf(ts) {
  const d = new Date(ts);
  return Number.isNaN(d.getTime()) ? new Date() : d;
}
export function dayKey(ts) {
  const d = dOf(ts);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
export function monthKey(ts) {
  const d = dOf(ts);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}
export function monthRange(month) {
  const [y, m] = String(month || '').split('-').map(Number);
  if (!y || !m || m < 1 || m > 12) return null;
  const start = new Date(y, m - 1, 1, 0, 0, 0, 0).getTime();
  const end = new Date(y, m, 1, 0, 0, 0, 0).getTime();
  return { start, end, label: `${y}年${m}月` };
}
/** 上一个自然月，用于月度复盘提醒 */
export function prevMonth(ts) {
  const d = dOf(ts);
  const p = new Date(d.getFullYear(), d.getMonth() - 1, 1);
  return `${p.getFullYear()}-${String(p.getMonth() + 1).padStart(2, '0')}`;
}
/** 最近 N 个自然月（含当月），升序 */
export function lastMonths(count, now) {
  const base = dOf(now || Date.now());
  const out = [];
  for (let i = count - 1; i >= 0; i--) {
    const d = new Date(base.getFullYear(), base.getMonth() - i, 1);
    out.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`);
  }
  return out;
}

/* ---------------- 记录校验 / 规范化 ---------------- */

let idSeq = 0;
export function newId(prefix) {
  idSeq = (idSeq + 1) % 100000;
  return `${prefix || 'r'}_${Date.now().toString(36)}${idSeq.toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`;
}

const clampStr = (v, max) => {
  if (v === null || v === undefined) return '';
  const s = String(v).trim();
  return s.length > max ? s.slice(0, max) : s;
};

/**
 * 把任意输入（表单 / 模型工具入参 / 规则解析结果）规范成一条合法记录。
 * @returns {{ok:true, record:object, warnings:string[]}|{ok:false, error:string}}
 */
export function normalizeRecord(raw, opts = {}) {
  const now = opts.now || Date.now();
  const categories = opts.categories || DEFAULT_CATEGORIES;
  const accounts = opts.accounts || DEFAULT_ACCOUNTS;
  const warnings = [];

  if (!raw || typeof raw !== 'object') return { ok: false, error: '记录必须是对象' };

  let type = clampStr(raw.type, 16).toLowerCase();
  // 中文别名容错（模型/用户都可能这么写）
  if (type === '支出' || type === '花' || type === 'out') type = 'expense';
  if (type === '收入' || type === 'in') type = 'income';
  if (type === '转账') type = 'transfer';
  if (!type) type = 'expense';
  if (!TYPES.includes(type)) return { ok: false, error: `type 必须是 ${TYPES.join('/')} 之一` };

  // 金额入口两条：外部给「元」（amount），内部复入口给「分」（cents，如批量导入/待确认落库/编辑回填）。
  // ★ cents 优先且必须是整数分——记录在系统里流转时只带 cents，这里不认就会「金额无效」。
  let cents = Number.isFinite(raw.cents) ? Math.round(raw.cents) : null;
  if (cents === null) cents = toCents(raw.amount);
  if (cents === null) {
    // 容错：模型有时把金额写成 "35元"
    cents = toCents(clampStr(raw.amount, 32));
  }
  if (cents === null) return { ok: false, error: '金额无效（需要数字，如 35 或 35.50）' };
  if (type === 'transfer') {
    if (cents === 0) return { ok: false, error: '转账金额不能为 0' };
    if (cents < 0) { cents = Math.abs(cents); warnings.push('转账金额已取正值'); }
  } else if (cents === 0) {
    return { ok: false, error: '金额不能为 0' };
  } else if (cents < 0) {
    cents = Math.abs(cents);
    warnings.push('金额已取正值（支出/收入用 type 表达方向）');
  }

  const accountNames = accounts.map((a) => a.name);
  let account = clampStr(raw.account, 24);
  if (!account) {
    account = type === 'income'
      ? (accountNames.includes('储蓄卡') ? '储蓄卡' : (accountNames[0] || '现金'))
      : (accountNames.includes('微信零钱') ? '微信零钱' : (accountNames[0] || '现金'));
    warnings.push(`未指定账户，默认「${account}」`);
  }
  if (accountNames.length && !accountNames.includes(account)) {
    warnings.push(`账户「${account}」不在账户表，已记为自定义账户`);
  }

  let toAccount = '';
  if (type === 'transfer') {
    toAccount = clampStr(raw.toAccount || raw.to_account, 24);
    if (!toAccount) return { ok: false, error: '转账需要对方账户 toAccount' };
    if (toAccount === account) return { ok: false, error: '转账的两个账户不能相同' };
    if (accountNames.length && !accountNames.includes(toAccount)) {
      warnings.push(`对方账户「${toAccount}」不在账户表，已记为自定义账户`);
    }
  }

  let category = clampStr(raw.category, 24);
  const kindForType = type === 'income' ? 'income' : 'expense';
  if (!category) {
    const guess = matchCategory(clampStr(raw.note, 200), categories, kindForType);
    category = guess.category || (kindForType === 'income' ? '其他收入' : '其他');
    warnings.push(`未指定分类，按备注推断「${category}」`);
  } else {
    const hit = categories.find((c) => c.name === category);
    if (hit && hit.kind !== kindForType && type !== 'transfer') {
      warnings.push(`分类「${category}」通常用于${hit.kind === 'income' ? '收入' : '支出'}，已按你指定的 type 记录`);
    }
  }

  let ts = raw.ts;
  if (typeof ts === 'string') {
    const parsed = Date.parse(ts);
    ts = Number.isNaN(parsed) ? null : parsed;
  }
  if (typeof ts !== 'number' || !Number.isFinite(ts)) {
    ts = now;
  } else if (ts < 1e11 && ts > 1e9) {
    ts = ts * 1000; // 容错：秒级时间戳
  }

  const tags = Array.isArray(raw.tags)
    ? raw.tags.map((t) => clampStr(t, 16)).filter(Boolean).slice(0, 8)
    : (raw.tag ? [clampStr(raw.tag, 16)] : []);

  const record = {
    id: clampStr(raw.id, 40) || newId('r'),
    type,
    cents,
    currency: (clampStr(raw.currency, 8) || BASE_CURRENCY).toUpperCase(),
    category,
    account,
    note: clampStr(raw.note, 200),
    tags,
    ts,
    day: dayKey(ts),
    month: monthKey(ts),
    source: clampStr(raw.source, 16) || 'panel',
    createdAt: raw.createdAt || now,
    // 备份导入要保留软删标记，否则「换机恢复」会把回收站里的账目一起复活成有效记录
    deleted: raw.deleted === true,
  };
  if (type === 'transfer') record.toAccount = toAccount;

  return { ok: true, record, warnings };
}

/** 按备注/文本猜分类：先精确名命中，再关键词命中 */
export function matchCategory(text, categories, kind) {
  const t = String(text || '');
  const pool = kind ? (categories || []).filter((c) => !kind || c.kind === kind) : (categories || []);
  for (const c of pool) if (t.includes(c.name)) return { category: c.name, matched: c.name };
  let best = null;
  for (const c of pool) {
    for (const k of c.keywords || []) {
      if (k && t.includes(k)) { best = { category: c.name, matched: k }; break; }
    }
    if (best) break;
  }
  return best || {};
}

/** 按文本猜账户（识账户简称：微信→微信零钱、支付宝、银行卡…） */
export function matchAccount(text, accounts) {
  const t = String(text || '');
  const alias = [
    ['微信零钱', ['微信', '零钱']],
    ['支付宝', ['支付宝', '花呗']],
    ['储蓄卡', ['储蓄卡', '银行卡', '借记卡']],
    ['信用卡', ['信用卡']],
    ['现金', ['现金', '纸币']],
  ];
  for (const a of accounts || []) if (t.includes(a.name)) return a.name;
  for (const [name, keys] of alias) {
    for (const k of keys) {
      if (t.includes(k)) return (accounts || []).some((a) => a.name === name) ? name : '';
    }
  }
  return '';
}

/* ---------------- 过滤 ---------------- */

/**
 * 统一过滤口径——列表、报表、问答、导出全部走这里，避免各处口径不一致。
 * filter: { month | from/to | type | category | account | tag | q | includeDeleted }
 */
export function filterRecords(records, filter = {}) {
  const list = Array.isArray(records) ? records : [];
  const use = filter.includeDeleted ? () => true : (r) => r && !r.deleted;
  const range = filter.month && !filter.from ? monthRange(filter.month) : null;
  const q = filter.q ? String(filter.q).trim().toLowerCase() : '';
  const accounts = String(filter.account || '');
  const cats = String(filter.category || '');

  return list.filter((r) => {
    if (!r || !use(r)) return false;
    if (range) { if (r.ts < range.start || r.ts >= range.end) return false; }
    if (!range && filter.from && r.ts < Number(filter.from)) return false;
    if (!range && filter.to && r.ts > Number(filter.to)) return false;
    if (filter.type && r.type !== filter.type) return false;
    if (cats && !cats.split(/[,，]/).map((s) => s.trim()).includes(r.category)) return false;
    if (accounts && !accounts.split(/[,，]/).map((s) => s.trim()).includes(r.account)) return false;
    if (filter.tag && !(r.tags || []).includes(filter.tag)) return false;
    if (q) {
      const hay = `${r.note || ''} ${r.category} ${r.account} ${(r.tags || []).join(' ')}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

export function sortRecords(records, order = 'desc') {
  const arr = (Array.isArray(records) ? records : []).slice();
  arr.sort((a, b) => (order === 'asc' ? a.ts - b.ts : b.ts - a.ts) || String(a.id).localeCompare(String(b.id)));
  return arr;
}

/* ---------------- 聚合 ---------------- */

const emptyMoney = () => ({ income: 0, expense: 0, transfer: 0 });

/**
 * 收支汇总（单位：分）。
 * transfer 不计入 income/expense，只单独记方向，避免"转账被当成消费"这种常见错账。
 */
export function summarize(records) {
  const m = emptyMoney();
  for (const r of records || []) {
    if (!r || r.deleted) continue;
    if (r.type === 'income') m.income += r.cents;
    else if (r.type === 'expense') m.expense += r.cents;
    else if (r.type === 'transfer') m.transfer += r.cents;
  }
  return { ...m, net: m.income - m.expense, count: (records || []).filter((r) => r && !r.deleted).length };
}

/** 分组聚合（分类/账户/标签/按日） */
export function groupSum(records, keyFn, type = 'expense') {
  const map = new Map();
  for (const r of records || []) {
    if (!r || r.deleted) continue;
    if (type !== 'all' && r.type !== type) continue;
    const k = keyFn(r) || '未分类';
    const cur = map.get(k) || { key: k, cents: 0, count: 0 };
    cur.cents += r.cents;
    cur.count += 1;
    map.set(k, cur);
  }
  const arr = [...map.values()].sort((a, b) => b.cents - a.cents);
  const total = arr.reduce((s, x) => s + x.cents, 0);
  for (const x of arr) x.percent = total > 0 ? +(x.cents / total * 100).toFixed(1) : 0;
  return arr;
}

export function byCategory(records, type = 'expense') {
  return groupSum(records, (r) => r.category, type);
}
export function byAccount(records, type = 'expense') {
  return groupSum(records, (r) => r.account, type);
}
export function byTag(records, type = 'expense') {
  const out = [];
  const seen = new Map();
  for (const r of records || []) {
    if (!r || r.deleted || (type !== 'all' && r.type !== type)) continue;
    for (const t of r.tags || []) {
      const cur = seen.get(t) || { key: t, cents: 0, count: 0 };
      cur.cents += r.cents; cur.count += 1;
      seen.set(t, cur);
    }
  }
  out.push(...[...seen.values()].sort((a, b) => b.cents - a.cents));
  return out;
}

/**
 * 按日趋势：给出该区间内每天的 收入/支出，缺日补 0，方便 echarts 直接画
 * @param opts.untilDay 只画到第几天——看当月时裁掉「未来日子」，
 *        否则 31 天的轴里后半个月永远是空白，图看着像坏了。
 */
export function dailySeries(records, month, opts = {}) {
  const range = monthRange(month);
  if (!range) return { label: month, days: [] };
  const daysInMonth = new Date(Number(range.label.match(/\d+年(\d+)月/)[1]), Number(month.split('-')[1]), 0).getDate();
  const map = new Map();
  for (let i = 1; i <= daysInMonth; i++) {
    map.set(`${month}-${String(i).padStart(2, '0')}`, { day: i, label: String(i), income: 0, expense: 0 });
  }
  for (const r of records || []) {
    if (!r || r.deleted) continue;
    const k = r.day || dayKey(r.ts);
    const slot = map.get(k);
    if (!slot) continue;
    if (r.type === 'income') slot.income += r.cents;
    else if (r.type === 'expense') slot.expense += r.cents;
  }
  const until = Math.min(daysInMonth, Number(opts.untilDay) || daysInMonth);
  return { month, days: [...map.values()].filter((d) => d.day <= until), daysInMonth };
}

/** 逐月趋势（近 N 月） */
export function monthlySeries(records, months) {
  const list = months || lastMonths(6);
  const map = new Map(list.map((m) => [m, { month: m, income: 0, expense: 0, net: 0 }]));
  for (const r of records || []) {
    if (!r || r.deleted) continue;
    const slot = map.get(r.month || monthKey(r.ts));
    if (!slot) continue;
    if (r.type === 'income') slot.income += r.cents;
    else if (r.type === 'expense') slot.expense += r.cents;
  }
  for (const s of map.values()) s.net = s.income - s.expense;
  return [...map.values()];
}

/**
 * 账户余额（分）= 初始额 + 收入 − 支出 − 转出 + 转入。
 * 信用卡同样累计（正数代表已刷卡额度），不做还款抵扣——P2 再做账单/还款口径。
 */
export function accountBalances(records, accounts) {
  const list = accounts && accounts.length ? accounts : DEFAULT_ACCOUNTS;
  const map = new Map(list.map((a) => [a.name, { account: a.name, kind: a.kind || 'other', cents: toCents(a.initial) || 0 }]));
  const slot = (name) => {
    if (!map.has(name)) map.set(name, { account: name, kind: 'custom', cents: 0 });
    return map.get(name);
  };
  for (const r of records || []) {
    if (!r || r.deleted) continue;
    if (r.type === 'income') slot(r.account).cents += r.cents;
    else if (r.type === 'expense') slot(r.account).cents -= r.cents;
    else if (r.type === 'transfer') {
      slot(r.account).cents -= r.cents;
      if (r.toAccount) slot(r.toAccount).cents += r.cents;
    }
  }
  const arr = [...map.values()];
  arr.sort((a, b) => b.cents - a.cents);
  return arr;
}

/** 账户集合（含记录里出现过的自定义账户），供下拉与设置页 */
export function usedAccounts(records, accounts) {
  const names = new Set((accounts || []).map((a) => a.name));
  for (const r of records || []) {
    if (!r) continue;
    names.add(r.account);
    if (r.toAccount) names.add(r.toAccount);
  }
  return [...names];
}

/* ---------------- 预算 ---------------- */

/**
 * budgets 形状：{ "餐饮": 1500, "交通": { monthly: 300 } } —— 两种写法都收。
 * 归一化成 { 分类: 每月预算元 }
 */
export function normalizeBudgets(raw) {
  const out = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const [k, v] of Object.entries(raw)) {
    const name = String(k).trim();
    if (!name) continue;
    const cents = toCents(v && typeof v === 'object' ? v.monthly : v);
    if (cents && cents > 0) out[name] = fromCents(cents);
  }
  return out;
}

/** 预算执行情况：ratio 可 > 1；warnAt 触发「快超了」提示 */
export function budgetStatus(records, budgets, month, warnAt = 0.8) {
  const range = monthRange(month);
  const inMonth = (records || []).filter((r) => r && !r.deleted && r.type === 'expense'
    && range && r.ts >= range.start && r.ts < range.end);
  const spent = new Map();
  for (const r of inMonth) spent.set(r.category, (spent.get(r.category) || 0) + r.cents);
  const rows = [];
  for (const [name, limitYuan] of Object.entries(normalizeBudgets(budgets))) {
    const limit = Math.round(limitYuan * 100);
    const used = spent.get(name) || 0;
    rows.push({
      category: name, month, limit, used,
      remaining: limit - used,
      ratio: limit > 0 ? +(used / limit).toFixed(3) : 0,
      over: used > limit,
      warn: used <= limit && limit > 0 && used / limit >= warnAt,
    });
  }
  rows.sort((a, b) => b.ratio - a.ratio);
  return rows;
}

/* ---------------- 报表（供前端 echarts 直接喂数据 & 供 ledger_report 工具） ---------------- */

/**
 * 产出「数据 + 图表语义」，不含 echarts option，避免后端耦合前端库。
 * 前端 panel.mjs 把它转成 option；这样后端零依赖、也能离线单测。
 */
export function buildReport(records, state, opts = {}) {
  const now = opts.now || Date.now();
  const month = opts.month || monthKey(now);
  const cats = (state && state.categories && state.categories.length) ? state.categories : DEFAULT_CATEGORIES;
  const accts = (state && state.accounts && state.accounts.length) ? state.accounts : DEFAULT_ACCOUNTS;

  const monthRecs = filterRecords(records, { month });
  const allRecs = filterRecords(records, {});
  const trend = monthlySeries(allRecs, lastMonths(6, now));

  const colorOf = (name) => (cats.find((c) => c.name === name) || {}).color || '#64748b';
  const catRows = byCategory(monthRecs, 'expense').map((x) => ({ ...x, color: colorOf(x.key) }));
  // 当月视图只画到今天，避免右半个月永远空着
  const isCurrentMonth = month === monthKey(now);

  return {
    month,
    monthLabel: (monthRange(month) || {}).label || month,
    summary: summarize(monthRecs),
    allTime: summarize(allRecs),
    incomeByCategory: byCategory(monthRecs, 'income').map((x) => ({ ...x, color: colorOf(x.key) })),
    expenseByCategory: catRows,
    expenseByAccount: byAccount(monthRecs, 'expense'),
    byTag: byTag(monthRecs, 'expense'),
    daily: dailySeries(monthRecs, month, isCurrentMonth ? { untilDay: new Date(now).getDate() } : {}),
    monthly: trend,
    balances: accountBalances(allRecs, accts),
    budgets: budgetStatus(allRecs, state && state.budgets, month),
    topExpenses: sortRecords(filterRecords(monthRecs, { type: 'expense' })).slice(0, 10)
      .map((r) => ({ id: r.id, ts: r.ts, day: r.day, category: r.category, account: r.account, note: r.note, cents: r.cents })),
    bigMonthOverMonth: (() => {
      const prev = trend[trend.length - 2];
      const cur = trend[trend.length - 1];
      if (!prev || !cur || prev.expense === 0) return null;
      const diff = cur.expense - prev.expense;
      return { prevMonth: prev.month, curMonth: cur.month, diff, pct: +((diff / prev.expense) * 100).toFixed(1) };
    })(),
  };
}

/** 一句话摘要（给 agent 朗读/回复用，中文，含金额） */
export function reportDigest(report) {
  const s = report.summary;
  const lines = [];
  lines.push(`${report.monthLabel}：支出 ${fmtYuan(s.expense)} 元，收入 ${fmtYuan(s.income)} 元，${s.net >= 0 ? '结余' : '超支'} ${fmtYuan(Math.abs(s.net))} 元，共 ${s.count} 笔。`);
  if (report.expenseByCategory.length) {
    lines.push('支出前三：' + report.expenseByCategory.slice(0, 3)
      .map((x) => `${x.key} ${fmtYuan(x.cents)} 元(${x.percent}%)`).join('、') + '。');
  }
  const overs = (report.budgets || []).filter((b) => b.over);
  if (overs.length) {
    lines.push('已超预算：' + overs.map((b) => `${b.category} 超 ${fmtYuan(b.used - b.limit)} 元`).join('、') + '。');
  }
  const mom = report.bigMonthOverMonth;
  if (mom && Math.abs(mom.pct) >= 15) {
    lines.push(mom.diff > 0 ? `比 ${mom.prevMonth} 多花 ${fmtYuan(mom.diff)} 元(${mom.pct}%)。` : `比 ${mom.prevMonth} 少花 ${fmtYuan(-mom.diff)} 元。`);
  }
  return lines.join('\n');
}

/* ---------------- CSV 导出 ---------------- */

const csvCell = (v) => {
  const s = v === null || v === undefined ? '' : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export function toCSV(records, opts = {}) {
  const sep = opts.sep || ',';
  const head = ['日期', '时间', '类型', '金额', '分类', '账户', '对方账户', '备注', '标签', '来源', '币种'];
  const typeName = { expense: '支出', income: '收入', transfer: '转账' };
  const rows = sortRecords(filterRecords(records, opts.filter || {}), 'asc').map((r) => [
    r.day || dayKey(r.ts),
    new Date(r.ts).toLocaleTimeString('zh-CN', { hour12: false }),
    typeName[r.type] || r.type,
    (r.type === 'expense' ? '-' : r.type === 'income' ? '+' : '') + fromCents(r.cents).toFixed(2),
    r.category, r.account, r.toAccount || '', r.note || '',
    (r.tags || []).join(' '), r.source || '', r.currency || BASE_CURRENCY,
  ]);
  return [head, ...rows].map((cols) => cols.map(csvCell).join(sep)).join('\r\n');
}

/** 导入行（导出的 CSV / 常见记账导出表头都认），返回待确认记录数组 */
const HEAD_MAP = {
  '日期': 'date', '时间': 'time', '类型': 'type', '金额': 'amount', '分类': 'category', '类别': 'category',
  '账户': 'account', '账号': 'account', '对方账户': 'toAccount', '备注': 'note', '说明': 'note', '标签': 'tags',
};
export function parseCSV(text, opts = {}) {
  const rows = splitCSV(String(text || ''));
  if (rows.length < 2) return { ok: false, error: '文件为空或缺少数据行' };
  const head = rows[0].map((h) => HEAD_MAP[String(h).trim().replace(/^"|"$/g, '')] || String(h).trim());
  const out = [];
  const errors = [];
  for (let i = 1; i < rows.length; i++) {
    const cells = rows[i];
    if (!cells.length || (cells.length === 1 && !cells[0].trim())) continue;
    const obj = {};
    head.forEach((k, idx) => { obj[k] = cells[idx]; });
    let ts = opts.now || Date.now();
    if (obj.date) {
      const m = String(obj.date).trim().match(/(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})/);
      if (m) {
        let hm = [0, 0];
        if (obj.time) { const tm = String(obj.time).trim().match(/(\d{1,2}):(\d{2})/); if (tm) hm = [Number(tm[1]), Number(tm[2])]; }
        ts = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), hm[0], hm[1]).getTime();
      }
    }
    let type = obj.type ? String(obj.type).trim() : '';
    let amount = obj.amount;
    if (/^-/.test(String(amount || ''))) { type = type || 'expense'; amount = String(amount).replace(/^-/, ''); }
    else if (/^\+/.test(String(amount || ''))) { type = type || 'income'; amount = String(amount).replace(/^\+/, ''); }
    const norm = normalizeRecord({
      type, amount, category: obj.category, account: obj.account,
      toAccount: obj.toAccount, note: obj.note, tags: obj.tags ? String(obj.tags).split(/\s+/) : [],
      ts, source: 'import',
    }, opts);
    if (norm.ok) out.push(norm.record); else errors.push({ line: i + 1, error: norm.error });
  }
  return { ok: true, records: out, errors };
}

function splitCSV(text) {
  const rows = [];
  let row = [], field = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') { if (text[i + 1] === '"') { field += '"'; i++; } else quoted = false; }
      else field += ch;
      continue;
    }
    if (ch === '"') { quoted = true; continue; }
    if (ch === ',') { row.push(field); field = ''; continue; }
    if (ch === '\r') continue;
    if (ch === '\n') { row.push(field); rows.push(row); row = []; field = ''; continue; }
    field += ch;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  return rows;
}

/* ---------------- 提醒（reminders/drain 通道，P1） ---------------- */

/**
 * 该发的提醒：① 预算超支/接近 ② 月初月度复盘 ③ 连续 N 天没记账。
 * 纯函数 + state.remindLog 幂等（同 key 只发一次），后端只负责搬运。
 */
export function dueReminders(state, now) {
  const at = now || Date.now();
  const records = (state && state.records) || [];
  const log = new Set((state && state.remindLog) || []);
  const cfg = Object.assign({ budgetWarn: 0.8, staleDays: 5, monthlyReview: true }, (state && state.settings) || {});
  const out = [];
  const push = (item) => {
    if (!item || log.has(item.key)) return;
    log.add(item.key);
    out.push(item);
  };

  const month = monthKey(at);
  for (const b of budgetStatus(records, state && state.budgets, month)) {
    if (b.over) {
      push({ key: `budget-over-${month}-${b.category}`, level: 'warn', title: `预算超支：${b.category}`, body: `${month} ${b.category}已用 ${fmtYuan(b.used)} 元 / 预算 ${fmtYuan(b.limit)} 元，超出 ${fmtYuan(b.used - b.limit)} 元。` });
    } else if (b.ratio >= cfg.budgetWarn) {
      push({ key: `budget-warn-${month}-${b.category}`, level: 'info', title: `预算提醒：${b.category}`, body: `${month} ${b.category}已用 ${fmtYuan(b.used)} 元，达预算 ${fmtYuan(b.limit)} 元的 ${(b.ratio * 100).toFixed(0)}%。` });
    }
  }

  if (cfg.monthlyReview) {
    const pm = prevMonth(at);
    const sum = summarize(filterRecords(records, { month: pm }));
    if (sum.count > 0) {
      push({ key: `review-${pm}`, level: 'info', title: `${(monthRange(pm) || {}).label || pm}记账复盘`, body: `支出 ${fmtYuan(sum.expense)} 元，收入 ${fmtYuan(sum.income)} 元，结余 ${fmtYuan(sum.net)} 元，共 ${sum.count} 笔。可以说「看下${pm}报表」。` });
    }
  }

  const rec = sortRecords(filterRecords(records, {}), 'desc');
  if (rec.length) {
    const lastDay = rec[0].day || dayKey(rec[0].ts);
    const gapDays = Math.floor((dayKey(at) > lastDay ? daysBetween(lastDay, dayKey(at)) : 0));
    if (gapDays >= cfg.staleDays) {
      push({ key: `stale-${lastDay}`, level: 'info', title: '好久没记账了', body: `最近一笔是 ${lastDay}，已 ${gapDays} 天。说「午饭15」或打开「记账面板」记一笔。` });
    }
  }

  return { items: out, remindLog: [...log] };
}

function daysBetween(aDay, bDay) {
  const [ay, am, ad] = aDay.split('-').map(Number);
  const [by, bm, bd] = bDay.split('-').map(Number);
  return Math.round((Date.UTC(by, bm - 1, bd) - Date.UTC(ay, am - 1, ad)) / 86400000);
}

/* ---------------- 默认 state ---------------- */

export function defaultState() {
  return {
    schema: SCHEMA_VERSION,
    records: [],
    categories: DEFAULT_CATEGORIES.map((c) => ({ ...c })),
    accounts: DEFAULT_ACCOUNTS.map((a) => ({ ...a })),
    budgets: {},
    settings: { budgetWarn: 0.8, staleDays: 5, monthlyReview: true, currency: BASE_CURRENCY },
    remindLog: [],
    rev: 0,
    updatedAt: 0,
  };
}

/** 记录进 state 前的最后收敛：补 day/month、砍容量，返回是否变化 */
export function tidyRecord(r) {
  if (!r || typeof r !== 'object') return null;
  const cents = Number.isFinite(r.cents) ? Math.round(r.cents) : toCents(r.amount);
  if (cents === null || !Number.isFinite(cents)) return null;
  const ts = Number.isFinite(r.ts) ? r.ts : Date.now();
  return {
    id: String(r.id || newId('r')),
    type: TYPES.includes(r.type) ? r.type : 'expense',
    cents,
    currency: String(r.currency || BASE_CURRENCY).toUpperCase(),
    category: String(r.category || '其他'),
    account: String(r.account || '现金'),
    toAccount: r.toAccount ? String(r.toAccount) : undefined,
    note: String(r.note || ''),
    tags: Array.isArray(r.tags) ? r.tags.map(String).slice(0, 8) : [],
    ts,
    day: String(r.day || dayKey(ts)),
    month: String(r.month || monthKey(ts)),
    source: String(r.source || 'panel'),
    createdAt: Number.isFinite(r.createdAt) ? r.createdAt : ts,
    deleted: !!r.deleted,
  };
}
