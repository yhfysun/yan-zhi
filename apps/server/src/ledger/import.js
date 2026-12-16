// 随手记 · 账单导入解析（支付宝 / 微信 / 通用 CSV）
//
// 设计口径：
//  - 只解析，不落库；落库与去重在 service.ts 的 importCommit 里做。
//  - 表头**嗅探 + 同义词容错**，不写死列序——各家、各版本列名/顺序都在变，写死必崩。
//  - 微信 CSV 前面有一堆元数据行、支付宝可能带汇总行 → 先定位「表头行」再解析。
//  - 宁缺勿错：解析不出金额/时间的行直接进 skipped，不猜。
//  - 编码在前端处理（TextDecoder utf-8→gbk 兜底），这里只吃已解码好的字符串。

import { toCents, matchCategory, matchAccount, dayKey, monthKey, newId, normalizeRecord } from './model.js';

/* ---------------- CSV 拆分 ---------------- */

/** 标准 CSV 行拆分：支持双引号包裹、引号转义("")、字段内逗号/换行。 */
export function splitCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  const s = String(text || '').replace(/\r\n?/g, '\n');
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (inQuotes) {
      if (ch === '"') {
        if (s[i + 1] === '"') { field += '"'; i++; }
        else inQuotes = false;
      } else field += ch;
      continue;
    }
    if (ch === '"') { inQuotes = true; continue; }
    if (ch === ',') { row.push(field); field = ''; continue; }
    if (ch === '\n') { row.push(field); rows.push(row); row = []; field = ''; continue; }
    field += ch;
  }
  if (field.length || row.length) { row.push(field); rows.push(row); }
  return rows;
}

/* ---------------- 表头同义词 ---------------- */

// 规范字段 → 可能出现的列名关键词（子串匹配，命中即认定）。
const HEADER_SYNONYMS = {
  time: ['交易时间', '交易创建时间', '付款时间', '发生时间', '记账日期', '记账时间', '时间', 'date', 'time', 'pay_time'],
  amount: ['金额', 'amount', '交易金额', '发生金额'],
  incomeAmount: ['收入金额', '收入金额(+元)', '收入金额（+元）', '收入(+元)', '贷方发生额'],
  expenseAmount: ['支出金额', '支出金额(-元)', '支出金额（-元）', '支出(-元)', '借方发生额'],
  direction: ['收/支', '收支', '收支', 'type', 'income_expense', '借贷标志'],
  counterparty: ['交易对方', '对方', '商户', '收款方', '付款方', 'merchant', 'counterparty', '收付款对象', '对方账号', '购买者'],
  product: ['商品说明', '商品名称', '商品', '交易说明', '内容', 'description', '备注说明', '交易内容'],
  fileCategory: ['交易分类', '交易类型', '业务类型', '分类', 'category'],
  payMethod: ['收/付款方式', '付款方式', '支付方式', '支付渠道', '交易渠道', 'payment_method', '支付金额方式'],
  txnId: ['交易订单号', '交易单号', '订单号', '商户订单号', '业务流水号', '账务流水号', '流水号', '交易号', 'transaction_id'],
};

const clean = (v) => String(v == null ? '' : v).trim();

/** 在若干行里找表头行：命中 time + amount 两个规范字段即认定。返回 { index, headers }。 */
export function findHeaderRow(rows) {
  for (let i = 0; i < Math.min(rows.length, 60); i++) {
    const cells = rows[i].map(clean);
    const hasTime = cells.some((c) => HEADER_SYNONYMS.time.some((k) => c.toLowerCase().includes(k.toLowerCase())));
    const hasAmount = cells.some((c) => HEADER_SYNONYMS.amount.some((k) => c.toLowerCase().includes(k.toLowerCase())));
    if (hasTime && hasAmount) return { index: i, headers: cells };
  }
  return { index: -1, headers: [] };
}

/** 表头 → 规范字段列索引映射（显式 columnMap 优先，其次同义词嗅探）。 */
export function mapColumns(headers, explicitMap = {}) {
  const lower = headers.map((h) => String(h || '').toLowerCase());
  const map = {};
  for (const field of Object.keys(HEADER_SYNONYMS)) {
    // 1) 用户显式指定列名（通用模式）
    const want = clean(explicitMap[field]);
    if (want) {
      const idx = headers.findIndex((h) => clean(h) === want);
      if (idx >= 0) { map[field] = idx; continue; }
    }
    // 2) 同义词嗅探（先精确包含，越长的关键词越优先，避免「金额」抢走「交易金额」）
    const keys = [...HEADER_SYNONYMS[field]].sort((a, b) => b.length - a.length);
    let hit = -1;
    for (const k of keys) {
      const kk = k.toLowerCase();
      hit = lower.findIndex((h) => h.includes(kk));
      if (hit >= 0) break;
    }
    if (hit >= 0) map[field] = hit;
  }
  // 双列格式（收入金额/支出金额）里没有独立「金额」列，amount 的同义词「金额」会误抓到
  // 「收入金额」——若 amount 与收入/支出列撞车，清空 amount，改由行循环走双列推导。
  if ((map.incomeAmount != null || map.expenseAmount != null)
    && (map.amount === map.incomeAmount || map.amount === map.expenseAmount)) {
    delete map.amount;
  }
  return map;
}

/** 按表头特征嗅探平台（仅用于文案/默认账户倾向，不影响解析正确性）。 */
export function detectPlatform(headers) {
  const j = headers.join('|');
  if (/交易分类/.test(j) && /商品说明/.test(j)) return 'alipay';
  if (/交易类型/.test(j) && /支付方式/.test(j)) return 'wechat';
  return 'generic';
}

/* ---------------- 单元格清洗 ---------------- */

/** 金额字符串 → 分。剥掉 ¥/￥/,、空格、全角；识别负号。 */
function parseAmount(raw) {
  let s = clean(raw).replace(/[¥￥,，\s]/g, '');
  if (!s) return null;
  const neg = /^[-(（]/.test(s);
  s = s.replace(/^[-(（]/, '').replace(/[)）]$/, '').replace(/[元]$/, '');
  const n = Number(s);
  if (!Number.isFinite(n)) return null;
  const cents = toCents(Math.abs(n));
  return cents == null ? null : { cents, neg };
}

/** 时间字符串 → ts(ms)。容错 2024/03/15、2024-3-15 14:22、2024年3月15日。 */
function parseTime(raw) {
  let s = clean(raw).replace(/[年月]/g, '-').replace(/日/g, '').replace(/\//g, '-').trim();
  s = s.replace(/-/g, (m, off) => m); // keep
  // 补零：2024-3-15 → 2024-03-15
  s = s.replace(/^(\d{4})-(\d{1,2})-(\d{1,2})/, (_x, y, mo, d) => `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`);
  const t = Date.parse(s.replace(' ', 'T').replace('T', ' ').replace(' ', 'T'));
  const t2 = Number.isNaN(t) ? Date.parse(s) : t;
  return Number.isNaN(t2) ? null : t2;
}

/** 收支方向 → type。支出→expense，收入→income，其它（不计收支/还款/提现）→ null（跳过）。 */
function parseDirection(raw) {
  const s = clean(raw);
  if (/支出|花|out|pay/i.test(s)) return 'expense';
  if (/收入|进|in|收款|refund收入/i.test(s) && !/退款/.test(s)) return 'income';
  if (/退款/.test(s)) return 'income'; // 退款视作收入回补
  return null;
}

/* ---------------- 主解析 ---------------- */

/**
 * 解析账单 CSV 文本为「待确认记录草稿」。
 * @returns { ok, records: Draft[], skipped: {line,reason}[], detectedPlatform, headers, needsMapping }
 * Draft: { key, type, cents, day, ts, category, account, note, txnId, _row }
 */
export function parseBill(text, opts = {}) {
  const { platform, columnMap = {}, categories = [], accounts = [] } = opts;
  const rows = splitCsv(text);
  if (!rows.length) return { ok: false, error: '文件为空', records: [], skipped: [], headers: [] };
  const { index: hIdx, headers } = findHeaderRow(rows);
  if (hIdx < 0) return { ok: false, error: '没找到表头行（需含「时间」「金额」列）', records: [], skipped: [], headers: [] };
  const col = mapColumns(headers, columnMap);
  const detected = platform && platform !== 'auto' ? platform : detectPlatform(headers);

  const hasSplitAmount = col.incomeAmount != null || col.expenseAmount != null;
  // 缺关键列 → 需要用户手动映射（时间必备；金额要么单列、要么收入/支出双列）
  if (col.time == null || (col.amount == null && !hasSplitAmount)) {
    return { ok: false, needsMapping: true, error: '未能自动识别「时间/金额」列，请手动指定', records: [], skipped: [], headers, detectedPlatform: detected };
  }

  const records = [];
  const skipped = [];
  for (let i = hIdx + 1; i < rows.length; i++) {
    const cells = rows[i];
    if (!cells || cells.every((c) => !clean(c))) continue;
    const get = (f) => (col[f] == null ? '' : clean(cells[col[f]]));

    // 金额与方向：单列 amount +（方向列 / 正负）优先；否则用 收入金额/支出金额 双列推导
    let amt = null;
    let type = null;
    if (col.amount != null) {
      amt = parseAmount(get('amount'));
      if (amt && amt.cents !== 0) {
        if (col.direction != null) type = parseDirection(get('direction'));
        if (!type) type = amt.neg ? 'expense' : null;
      }
    }
    if (!amt || amt.cents === 0 || !type) {
      const inc = col.incomeAmount != null ? parseAmount(get('incomeAmount')) : null;
      const exp = col.expenseAmount != null ? parseAmount(get('expenseAmount')) : null;
      if (exp && exp.cents > 0) { amt = exp; type = 'expense'; }
      else if (inc && inc.cents > 0) { amt = inc; type = 'income'; }
    }
    if (!amt || amt.cents === 0) { skipped.push({ line: i + 1, reason: '无有效金额' }); continue; }
    const ts = parseTime(get('time'));
    if (!ts) { skipped.push({ line: i + 1, reason: '时间无法解析' }); continue; }
    if (!type) { skipped.push({ line: i + 1, reason: '非收支（还款/提现/不计收支）' }); continue; }

    const counterparty = get('counterparty');
    const product = get('product');
    const note = [counterparty, product].filter(Boolean).join(' ').slice(0, 200) || (type === 'income' ? '收入' : '支出');

    // 分类：优先文件自带分类命中我们的分类名，否则按 note 猜
    let category = '';
    const fileCat = get('fileCategory');
    if (fileCat) {
      const hit = (categories || []).find((c) => c.name === fileCat && (type === 'income' ? c.kind === 'income' : c.kind === 'expense'));
      if (hit) category = hit.name;
    }
    if (!category) {
      const guess = matchCategory(`${counterparty} ${product} ${fileCat}`, categories, type === 'income' ? 'income' : 'expense');
      category = guess.category || '';
    }

    // 账户：付款方式/支付方式列猜；否则按平台给默认倾向
    let account = matchAccount(`${get('payMethod')} ${counterparty}`, accounts) || '';
    if (!account) {
      const prefer = detected === 'alipay' ? '支付宝' : detected === 'wechat' ? '微信零钱' : '';
      account = prefer && (accounts || []).some((a) => a.name === prefer) ? prefer : '';
    }

    const txnId = get('txnId');
    const key = txnId
      ? `bill-${detected}-${txnId}`
      : `bill-${detected}-${dayKey(ts)}-${amt.cents}-${counterparty.slice(0, 10)}`;

    records.push({
      key,
      type,
      cents: amt.cents,
      ts,
      day: dayKey(ts),
      category,
      account,
      note,
      txnId,
      _row: i + 1,
    });
  }

  return { ok: true, records, skipped, detectedPlatform: detected, headers, col };
}

/** 草稿 → normalizeRecord 入参（元）。 */
export function draftToRaw(d) {
  return {
    id: d.key,
    type: d.type,
    cents: d.cents,
    ts: d.ts,
    category: d.category || undefined,
    account: d.account || undefined,
    note: d.note,
    source: 'import',
  };
}

export { newId };
