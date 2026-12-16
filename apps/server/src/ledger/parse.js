// 随手记 · 本地规则解析（离线，零大模型）
//
// 定位：把「中午吃饭35」「昨天工资8000」「给妈转了1000」这类**规整口语**在本地拆成结构化记录。
//   - 命中完整 → 面板直接预填/落库（离线也能用，这是「离线免费」地板的一部分）
//   - 命中不全 → 返回 missing[]，让表单补，或（联网时）交给模型兜底
// ★ 不追求自然语言全能，只做「高置信规则 + 明确缺口」，宁缺勿错：
//   错记一笔账比记不了更伤信任。模型兜底是 L1 加分，不是这里的责任。

import { toCents, matchCategory, matchAccount, dayKey, monthKey, newId, normalizeRecord, TYPES } from './model.js';

const CN_NUM = { 零: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
const CN_UNIT = { 十: 10, 百: 100, 千: 1000 };

/** 中文数字（支持到 万，够记账用）。单位后缀：k/w＝千，万＝万——别混，1.2k 是 1200 不是 12000 */
export function cnToNumber(s) {
  const str = String(s || '').trim();
  if (!str) return null;
  if (/^\d+(\.\d+)?$/.test(str)) return Number(str);
  if (/^[\d.]+\s*[kKwW万]$/.test(str)) {
    const n = Number(str.replace(/[kKwW万]/, ''));
    if (!Number.isFinite(n)) return null;
    return /万/.test(str) ? n * 10000 : n * 1000;
  }
  if (!str.includes('万')) return cnSmall(str);
  const [big, small] = str.split('万');
  const b = cnSmall(big);
  if (b === null) return null;
  if (!small) return b * 10000;
  const t = cnSmall(small);
  if (t === null) return null;
  // 「三万五」口语里是 35000：万后面的单个数字省略了千位
  return b * 10000 + (small.length === 1 && t < 10 ? t * 1000 : t);
}
/** 万以内的中文数字：支持「十五」「一百二十」「两千」这类省略写法 */
function cnSmall(str) {
  if (!str) return 0;
  if (/^\d+(\.\d+)?$/.test(str)) return Number(str);
  let total = 0, cur = 0, seen = false;
  for (const ch of str) {
    if (ch === '万') { total = (total + cur) * 10000; cur = 0; seen = true; continue; }
    if (CN_UNIT[ch] !== undefined) {
      // 「十五」＝15：单位前的「一」通常被吞掉
      total += (cur || 1) * CN_UNIT[ch];
      cur = 0; seen = true; continue;
    }
    if (CN_NUM[ch] !== undefined) { cur = CN_NUM[ch]; seen = true; continue; }
    return null;
  }
  return seen ? total + cur : null;
}

/** 从文本里抠金额：阿拉伯数字（带 k/万/块/元 容错）或中文数字 */
export function extractAmount(text) {
  const t = String(text || '');
  // 1) 35 / 35.5 / 35元 / 35块 / 35钱 / 1.2k / 3万
  let m = t.match(/(\d+(?:\.\d+)?)\s*(?:元|块|钱|米|円|円|円)?/);
  const suffixed = t.match(/(\d+(?:\.\d+)?)\s*[kK万千wW]/);
  if (suffixed) {
    const v = cnToNumber(suffixed[0]);
    if (v && v > 0) return { cents: toCents(v), raw: suffixed[0] };
  }
  if (m) {
    const v = Number(m[1]);
    if (Number.isFinite(v) && v > 0) return { cents: toCents(v), raw: m[0] };
  }
  // 2) 中文数字 + 单位，如「三十五块」
  const cn = t.match(/[零一二两三四五六七八九十百千]+(?:万)?[零一二两三四五六七八九十百千]*(?:\.[一二两三四五六七八九十]+)?\s*(?:元|块|钱)/);
  if (cn) {
    const v = cnToNumber(cn[0].replace(/[元块钱]/g, '').trim());
    if (v && v > 0) return { cents: toCents(v), raw: cn[0] };
  }
  // 3) 裸中文数字（「午饭三十五」）——保守：要求长度≥2 以免「一改」「万」误判
  const bare = t.match(/[零一二两三四五六七八九十]{2,}/);
  if (bare) {
    const v = cnToNumber(bare[0]);
    if (v && v >= 1 && v <= 1000000) return { cents: toCents(v), raw: bare[0] };
  }
  return null;
}

const WEEK = ['日', '天', '一', '二', '三', '四', '五', '六'];

/** 相对日期：今天/昨天/前天/大前天/N天前/上周X/这周X/X月X日/XXXX-X-X/X.X */
export function extractDate(text, now) {
  const base = now || Date.now();
  const t = String(text || '');
  const d = new Date(base);
  const at = (y, m, day) => new Date(y, m - 1, day, d.getHours(), d.getMinutes(), d.getSeconds(), 0).getTime();

  let m = t.match(/(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})日?/);
  if (m) return { ts: at(+m[1], +m[2], +m[3]), raw: m[0] };

  m = t.match(/(\d{1,2})月(\d{1,2})[日号]/);
  if (m) {
    let y = d.getFullYear();
    const cand = at(y, +m[1], +m[2]);
    if (cand > base + 86400000) y -= 1; // 未来 → 认为是去年
    return { ts: at(y, +m[1], +m[2]), raw: m[0] };
  }
  if (/前天|前日/.test(t)) return { ts: shift(base, -2), raw: '前天' };
  if (/大前天/.test(t)) return { ts: shift(base, -3), raw: '大前天' };
  if (/昨天|昨日/.test(t)) return { ts: shift(base, -1), raw: '昨天' };
  if (/今天|今日|现在|刚刚|刚才/.test(t)) return { ts: base, raw: '今天' };
  m = t.match(/(\d+)\s*天前/);
  if (m) return { ts: shift(base, -Number(m[1])), raw: m[0] };
  m = t.match(/(?:(上|上上|这|本|下)?\s*(?:周|星期|礼拜)|)([一二三四五六日天])(?:的)?/);
  const wk = t.match(/(上上|上|这|本|下)(?:周|星期|礼拜)([一二三四五六日天])/);
  if (wk) {
    const dir = wk[1] === '下' ? 1 : wk[1] === '上上' ? -2 : wk[1] === '上' ? -1 : 0;
    const idx = WEEK.indexOf(wk[2]);
    const delta = dir * 7 + (idx === -1 ? 0 : idx - d.getDay());
    return { ts: shift(base, delta), raw: wk[0] };
  }
  m = t.match(/上个月|上月/);
  if (m) { const p = new Date(d.getFullYear(), d.getMonth() - 1, Math.min(d.getDate(), 28)); return { ts: p.getTime(), raw: m[0] }; }
  m = t.match(/这个月|本月|这个月/);
  if (m) return { ts: base, raw: '本月' };
  return { ts: base, raw: '' };
}
function shift(ts, days) {
  const d = new Date(ts);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + days, d.getHours(), d.getMinutes(), d.getSeconds(), 0).getTime();
}

const INCOME_KEYS = ['工资', '薪水', '发薪', '月薪', '到账', '收到', '收入', '奖金', '年终奖', '绩效', '提成', '报销款', '退款', '退货', '返现', '利息', '收益', '分红', '理财', '兼职', '外快', '私活', '稿费', '中奖', '红包收', '入账', '补贴', '退税'];
const TRANSFER_KEYS = ['转账', '转了', '转给', '打款给', '汇款给', '转给', '转到', '打给', '汇给'];
const EXPENSE_KEYS = ['花了', '支出', '付了', '付款', '买', '消费', '开销', '支付', '交', '充', '还信用卡', '还款'];

/**
 * 解析一句话 → 结构化「待确认记录」。
 * @returns {{ok:boolean, confidence:'full'|'partial'|'none', parts:object, missing:string[], hint:string, text:string}}
 */
export function parseOne(text, opts = {}) {
  const raw = String(text || '').trim().replace(/^记账[:：]\s*/, '');
  const now = opts.now || Date.now();
  const categories = opts.categories || [];
  const accounts = opts.accounts || [];
  if (!raw) return { ok: false, confidence: 'none', parts: {}, missing: ['text'], hint: '空内容', text: raw };

  const amt = extractAmount(raw);
  const date = extractDate(raw, now);

  let type = 'expense';
  const hitIncome = INCOME_KEYS.find((k) => raw.includes(k));
  const hitTransfer = TRANSFER_KEYS.find((k) => raw.includes(k));
  const hitExpense = EXPENSE_KEYS.find((k) => raw.includes(k));
  if (hitTransfer) type = 'transfer';
  else if (hitIncome) type = 'income';
  else if (hitExpense) type = 'expense';
  else {
    // 靠分类倾向兜：命中收入类分类名 → income
    const c = matchCategory(raw, categories.length ? categories : [], null);
    if (c.category) {
      const def = (categories.length ? categories : []).find((x) => x.name === c.category);
      if (def && def.kind === 'income') type = 'income';
    }
  }

  const cat = matchCategory(raw, categories.length ? categories : [], type === 'income' ? 'income' : 'expense');
  const account = matchAccount(raw, accounts);
  const missing = [];
  if (!amt) missing.push('amount');
  if (type === 'transfer' && !account) missing.push('account');
  if (type === 'transfer') missing.push('toAccount');

  const note = cleanNote(raw, amt, date);
  const confidence = !amt ? 'none' : (missing.length ? 'partial' : (cat.category ? 'full' : 'partial'));

  return {
    ok: !!amt,
    confidence,
    text: raw,
    missing,
    parts: {
      type,
      amount: amt ? amt.cents / 100 : null,
      cents: amt ? amt.cents : null,
      category: cat.category || '',
      account: account || '',
      note,
      ts: date.ts,
      day: dayKey(date.ts),
      month: monthKey(date.ts),
      source: 'rule',
      matched: { amount: amt ? amt.raw : '', date: date.raw, category: cat.matched || '', account: account || '' },
    },
    hint: !amt ? '没识别出金额，请补上（如「35」）' : (missing.length ? `还需补：${missing.join('、')}` : '识别完整，可确认'),
  };
}

/** 去掉金额/日期/类型词，剩下的当备注；保守清洗，宁可留冗余也不清空 */
function cleanNote(text, amt, date) {
  let s = text;
  if (date && date.raw) s = s.replace(date.raw, '');
  if (amt && amt.raw) s = s.replace(String(amt.raw).trim(), '');
  s = s.replace(/(记账|记录一笔|帮我记|记一笔|记一下)/g, '');
  s = s.replace(/\s+/g, ' ').trim();
  s = s.replace(/^[，,、。.\-—:：]+|[，,、。.\-—:：]+$/g, '');
  return s.slice(0, 60);
}

/** 多行/账单粘贴：逐行解析，返回可确认列表 */
export function parseMulti(text, opts = {}) {
  const lines = String(text || '').split(/\r?\n|;|；/).map((s) => s.trim()).filter(Boolean);
  const parsed = [];
  const skipped = [];
  for (const ln of lines) {
    const r = parseOne(ln, opts);
    if (r.ok) parsed.push(r); else skipped.push({ text: ln, reason: r.hint });
  }
  return { parsed, skipped, total: lines.length };
}

/** 把解析结果转成可直接落库的记录（走同一套 normalizeRecord 校验） */
export function toRecord(parsed, opts = {}) {
  if (!parsed || !parsed.ok) return { ok: false, error: (parsed && parsed.hint) || '无法解析' };
  const src = { ...parsed.parts, amount: parsed.parts.amount };
  delete src.cents; delete src.day; delete src.month; delete src.matched;
  return normalizeRecord(src, opts);
}

export { newId, TYPES };
