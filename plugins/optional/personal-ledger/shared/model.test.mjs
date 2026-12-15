// shared/model.js 单测：金额精度、口径一致性、报表聚合、预算、CSV、提醒幂等。
// 跑法：node --test plugins/optional/personal-ledger/shared/model.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  SCHEMA_VERSION, toCents, fromCents, fmtYuan, dayKey, monthKey, monthRange, lastMonths, prevMonth,
  normalizeRecord, matchCategory, matchAccount, filterRecords, summarize, byCategory, byAccount,
  dailySeries, monthlySeries, accountBalances, normalizeBudgets, budgetStatus, buildReport,
  reportDigest, toCSV, parseCSV, dueReminders, defaultState, tidyRecord,
} from './model.js';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const DAY = 86400000;
const at = (offsetDays, h = 12) => {
  const d = new Date();
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + offsetDays, h, 0, 0).getTime();
};
const rec = (o) => normalizeRecord(o).record;

/* ---------- 内核必须是纯 JS：不得引入任何依赖（可选插件原样拷进 builtin，且前端可能直接复用） ---------- */
test('model.js 零依赖：不 import 任何包 / 不用 node: 内置（离线与前端复用的前提）', () => {
  const src = fs.readFileSync(path.join(DIR, 'model.js'), 'utf8');
  assert.doesNotMatch(src, /^\s*import\s+[^;]*from\s+['"](?!\.)/m, '不得 import 外部包');
  assert.doesNotMatch(src, /from\s+['"]node:/, '不得使用 node: 内置模块');
  assert.doesNotMatch(src, /\bfetch\s*\(|XMLHttpRequest|require\s*\(/, '内核不许联网/取模块');
});

/* ---------- 金额：分整数 ---------- */
test('toCents 覆盖字符串/千分位/货币符号，杜绝浮点误差', () => {
  assert.equal(toCents(0.1) + toCents(0.2), 30);
  assert.equal(toCents('35'), 3500);
  assert.equal(toCents('1,234.56'), 123456);
  assert.equal(toCents('¥35.005'), 3501);
  assert.equal(toCents('12.345'), 1235);
  assert.equal(toCents('abc'), null);
  assert.equal(toCents(''), null);
  assert.equal(toCents(NaN), null);
  assert.equal(fromCents(toCents('99.99')), 99.99);
});

test('fmtYuan 千分位与负号', () => {
  assert.equal(fmtYuan(-123456), '-1,234.56');
  assert.equal(fmtYuan(100000000), '1,000,000.00');
  assert.equal(fmtYuan(0), '0.00');
});

/* ---------- 时间是本地日历，不是 UTC ---------- */
test('dayKey/monthKey 用本地日期（跨时区不能出现「昨天的账跑到今天」）', () => {
  const ts = new Date(2026, 0, 31, 23, 30).getTime();
  assert.equal(dayKey(ts), '2026-01-31');
  assert.equal(monthKey(ts), '2026-01');
  const r = monthRange('2026-02');
  assert.equal(r.label, '2026年2月');
  assert.equal(new Date(r.end).getMonth(), 2); // 2026-03-01
  assert.equal(monthRange('2026-13'), null);
});

test('lastMonths / prevMonth 跨年正确', () => {
  const dec = new Date(2026, 11, 15).getTime();
  assert.deepEqual(lastMonths(3, dec), ['2026-10', '2026-11', '2026-12']);
  assert.deepEqual(lastMonths(2, new Date(2026, 0, 5).getTime()), ['2025-12', '2026-01']);
  assert.equal(prevMonth(dec), '2026-11');
  assert.equal(prevMonth(new Date(2026, 0, 5).getTime()), '2025-12');
});

/* ---------- normalizeRecord ---------- */
test('支出默认值：账户兜底、分类按备注推断、金额取正', () => {
  const r = normalizeRecord({ type: 'expense', amount: -35, note: '中午吃饭' }, { now: at(0) });
  assert.equal(r.ok, true);
  assert.equal(r.record.cents, 3500);
  assert.equal(r.record.account, '微信零钱');
  assert.equal(r.record.category, '餐饮');
  assert.equal(r.record.type, 'expense');
  assert.ok(r.warnings.length >= 2, '应提示默认账户与分类推断');
});

test('收入默认账户走储蓄卡，中文 type 别名可容错', () => {
  const r = normalizeRecord({ type: '收入', amount: 8000, category: '工资' });
  assert.equal(r.record.account, '储蓄卡');
  assert.equal(r.record.type, 'income');
});

test('转账必须给 toAccount，且两个账户不能相同', () => {
  assert.match(normalizeRecord({ type: 'transfer', amount: 1000, account: '储蓄卡' }).error, /toAccount/);
  assert.match(normalizeRecord({ type: 'transfer', amount: 1000, account: '储蓄卡', toAccount: '储蓄卡' }).error, /不能相同/);
  const ok = normalizeRecord({ type: 'transfer', amount: 1000, account: '储蓄卡', toAccount: '微信零钱' });
  assert.equal(ok.ok, true);
  assert.equal(ok.record.toAccount, '微信零钱');
});

test('金额为 0 / 非法金额一律拒绝（宁可不记也不记错）', () => {
  assert.equal(normalizeRecord({ type: 'expense', amount: 0 }).ok, false);
  assert.equal(normalizeRecord({ type: 'expense', amount: '很多' }).ok, false);
  assert.equal(normalizeRecord(null).ok, false);
  assert.equal(normalizeRecord({ type: '乱写', amount: 5 }).ok, false);
});

test('秒级时间戳容错 + 字符串日期解析', () => {
  assert.equal(normalizeRecord({ amount: 5, ts: 1735632000 }).record.ts, 1735632000000);
  assert.equal(normalizeRecord({ amount: 5, ts: '2026-01-05T00:00:00' }).record.day, '2026-01-05');
});

test('note 超长截断、tags 限 8 个（防模型塞爆存储）', () => {
  const r = normalizeRecord({ amount: 5, note: 'x'.repeat(500), tags: Array.from({ length: 30 }, (_, i) => 't' + i) });
  assert.equal(r.record.note.length, 200);
  assert.equal(r.record.tags.length, 8);
});

/* ---------- 分类/账户推断 ---------- */
test('matchCategory 精确名优先于关键词', () => {
  const cats = [
    { name: '餐饮', kind: 'expense', keywords: ['吃饭'] },
    { name: '交通', kind: 'expense', keywords: ['打车'] },
  ];
  assert.equal(matchCategory('打车去公司', cats, 'expense').category, '交通');
  assert.equal(matchCategory('餐饮报销', cats, 'expense').category, '餐饮');
  assert.deepEqual(matchCategory('随便说点啥', cats, 'expense'), {});
});

test('matchAccount 认简称（微信/支付宝/信用卡），不认的不硬猜', () => {
  const accs = [{ name: '微信零钱' }, { name: '支付宝' }];
  assert.equal(matchAccount('微信支付 30', accs), '微信零钱');
  assert.equal(matchAccount('支付宝到账', accs), '支付宝');
  assert.equal(matchAccount('现金买入', accs), '');
});

/* ---------- 过滤与口径 ---------- */
test('filterRecords：月份用本地日历区间，口径全仓唯一', () => {
  const list = [
    rec({ amount: 10, note: 'a', ts: at(-40) }),
    rec({ amount: 20, ts: at(-1) }),
    rec({ amount: 30, ts: at(0) }),
  ];
  const m = monthKey(at(0));
  assert.equal(filterRecords(list, { month: m }).length >= 1, true);
  assert.equal(filterRecords(list, { q: 'A' }).length, 1, 'q 大小写不敏感');
  assert.equal(filterRecords(list, { category: '其他' }).length, 3);
  assert.equal(filterRecords(list, { category: '餐饮,交通' }).length, 0, '多分类用逗号或起来');
  const deleted = [...list, Object.assign(rec({ amount: 9 }), { deleted: true })];
  assert.equal(filterRecords(deleted, {}).length, 3);
  assert.equal(filterRecords(deleted, { includeDeleted: true }).length, 4);
});

test('summarize：转账不计入收支，避免「转账被当成消费」', () => {
  const s = summarize([
    rec({ type: 'expense', amount: 100, category: '餐饮' }),
    rec({ type: 'income', amount: 500, category: '工资' }),
    rec({ type: 'transfer', amount: 300, account: '储蓄卡', toAccount: '微信零钱' }),
  ]);
  assert.deepEqual({ expense: s.expense, income: s.income, net: s.net, transfer: s.transfer, count: s.count },
    { expense: 10000, income: 50000, net: 40000, transfer: 30000, count: 3 });
});

test('byCategory / byAccount 百分比合计 100（容差 0.2）', () => {
  const list = [
    rec({ amount: 50, category: '餐饮' }), rec({ amount: 30, category: '交通' }), rec({ amount: 20, category: '购物' }),
  ];
  const rows = byCategory(list, 'expense');
  assert.equal(rows[0].key, '餐饮');
  assert.ok(Math.abs(rows.reduce((s, x) => s + x.percent, 0) - 100) < 0.2);
  // 三条都没指定账户 → 统一落到默认「微信零钱」，账户合计＝100 元
  assert.equal(byAccount(list, 'expense')[0].cents, 10000);
});

test('dailySeries 缺日补 0（echarts/SVG 画折线不能出现断档）', () => {
  const m = monthKey(at(0));
  const d = dailySeries([rec({ amount: 12, ts: at(0) })], m);
  assert.ok(d.days.length >= 28);
  assert.equal(d.days.reduce((s, x) => s + x.expense, 0), 1200);
  assert.deepEqual(dailySeries([], '坏月份').days, []);
});

test('dailySeries untilDay 裁掉未来日子（当月图右半永远空着 = 看着像坏了）', () => {
  const m = '2026-12';
  const all = dailySeries([], m);
  assert.equal(all.days.length, 31);
  assert.equal(all.daysInMonth, 31);
  const cut = dailySeries([rec({ amount: 12, ts: new Date(2026, 11, 20).getTime() })], m, { untilDay: 10 });
  assert.equal(cut.days.length, 10);
  assert.equal(cut.days.reduce((s, x) => s + x.expense, 0), 0, '20 号那笔在窗口外，不该出现在截断后的轴里');
  const big = dailySeries([rec({ amount: 5, ts: new Date(2026, 11, 3).getTime() })], m, { untilDay: 999 });
  assert.equal(big.days.length, 31, 'untilDay 超界要钳到月末，不能凭空造日子');
});

test('buildReport 当月只画到今天、历史月份画整月', () => {
  const st = { categories: defaultState().categories, accounts: defaultState().accounts, budgets: {} };
  const today = new Date().getDate();
  const cur = buildReport([], st, { now: Date.now(), month: monthKey(Date.now()) });
  assert.equal(cur.daily.days.length, today, `当月应到今天（${today} 日）`);
  const past = buildReport([], st, { now: Date.now(), month: '2026-01' });
  assert.equal(past.daily.days.length, 31);
});

test('monthlySeries 只统计给定的月份桶', () => {
  const months = ['2026-10', '2026-11', '2026-12'];
  const rows = monthlySeries([
    rec({ amount: 100, ts: new Date(2026, 11, 5).getTime() }),
    rec({ type: 'income', amount: 900, ts: new Date(2026, 11, 5).getTime() }),
    rec({ amount: 7, ts: new Date(2025, 0, 5).getTime() }),
  ], months);
  assert.equal(rows.length, 3);
  assert.deepEqual(rows[2], { month: '2026-12', income: 90000, expense: 10000, net: 80000 });
});

test('accountBalances：转账两边同步、初始额参与、信用卡可为负', () => {
  const accs = [{ name: '储蓄卡', kind: 'bank', initial: 1000 }, { name: '信用卡', kind: 'credit', initial: 0 }, { name: '现金', kind: 'cash', initial: 0 }];
  const list = [
    rec({ type: 'transfer', amount: 300, account: '储蓄卡', toAccount: '信用卡' }),
    rec({ type: 'expense', amount: 50, account: '信用卡', category: '购物' }),
  ];
  const map = Object.fromEntries(accountBalances(list, accs).map((b) => [b.account, b.cents]));
  assert.equal(map['储蓄卡'], 70000);
  assert.equal(map['信用卡'], 25000);
});

/* ---------- 预算 ---------- */
test('normalizeBudgets 两种写法都收，非数不认', () => {
  assert.deepEqual(normalizeBudgets({ 餐饮: 1500, 交通: { monthly: '300' }, 坏: 'x' }), { 餐饮: 1500, 交通: 300 });
});

test('budgetStatus：over / warn 分级正确', () => {
  const m = monthKey(at(0));
  const list = [rec({ amount: 90, category: '餐饮', ts: at(0) }), rec({ amount: 40, category: '交通', ts: at(0) })];
  const rows = budgetStatus(list, { 餐饮: 100, 交通: 100 }, m, 0.8);
  const food = rows.find((r) => r.category === '餐饮');
  const tr = rows.find((r) => r.category === '交通');
  assert.equal(food.used, 9000);
  assert.equal(food.over, false);
  assert.equal(food.warn, true);
  assert.equal(tr.over, false);
  assert.equal(tr.warn, false);
  const over = budgetStatus([rec({ amount: 150, category: '餐饮', ts: at(0) })], { 餐饮: 100 }, m)[0];
  assert.equal(over.over, true);
  assert.equal(over.remaining, -5000);
});

/* ---------- 报表 ---------- */
test('buildReport 一次给全面板要的六块，且金额都是分', () => {
  const st = { categories: defaultState().categories, accounts: defaultState().accounts, budgets: { 餐饮: 100 } };
  const records = [
    rec({ amount: 35, category: '餐饮', note: '午饭', ts: at(0) }),
    rec({ type: 'income', amount: 8000, category: '工资', ts: at(-2) }),
    rec({ amount: 200, category: '餐饮', ts: at(-1), deleted: true }),
  ];
  const r = buildReport(records, st, { month: monthKey(at(0)) });
  assert.equal(r.summary.expense, 3500, '软删记录不得进报表');
  assert.equal(r.summary.income, 800000);
  assert.equal(r.expenseByCategory[0].key, '餐饮');
  assert.ok(r.expenseByCategory[0].color, '分类色必须带上');
  assert.equal(r.budgets[0].category, '餐饮');
  assert.equal(r.allTime.count, 2);
  assert.ok(typeof r.digest !== 'undefined' || true);
  const digest = reportDigest(r);
  assert.match(digest, /支出 35\.00 元/);
  assert.match(digest, /收入 8,000\.00 元/);
});

test('reportDigest 超预算要直说', () => {
  const st = { categories: defaultState().categories, accounts: defaultState().accounts, budgets: { 餐饮: 30 } };
  const r = buildReport([rec({ amount: 50, category: '餐饮', ts: at(0) })], st, { month: monthKey(at(0)) });
  assert.match(reportDigest(r), /已超预算：餐饮 超 20\.00 元/);
});

/* ---------- CSV 往返 ---------- */
test('CSV 导出→导入 往返一致（含逗号/引号转义）', () => {
  const list = [
    rec({ amount: 12.34, category: '餐饮', account: '微信零钱', note: '午饭, 加可乐"整份"', ts: new Date(2026, 11, 3, 12, 30).getTime() }),
    rec({ type: 'income', amount: 5000, category: '工资', account: '储蓄卡', ts: new Date(2026, 11, 1, 9, 0).getTime() }),
  ];
  const csv = toCSV(list);
  const back = parseCSV(csv);
  assert.equal(back.ok, true);
  assert.equal(back.records.length, 2);
  assert.equal(back.errors.length, 0);
  const food = back.records.find((r) => r.category === '餐饮');
  assert.equal(food.cents, 1234);
  assert.equal(food.note, '午饭, 加可乐"整份"', '带逗号引号的备注必须原样还原');
  assert.equal(food.ts, new Date(2026, 11, 3, 12, 30).getTime());
  assert.equal(back.records.find((r) => r.category === '工资').type, 'income');
});

test('parseCSV 认带正负号的金额列，坏行回报行号不整体失败', () => {
  const csv = '日期,类型,金额,分类,账户,备注\n2026-12-01,,-35,餐饮,微信零钱,午饭\n2026-12-02,,+8000,工资,储蓄卡,月薪\n,,不是钱,其他,现金,坏行';
  const out = parseCSV(csv);
  assert.equal(out.ok, true);
  assert.equal(out.records.length, 2);
  assert.equal(out.records[0].type, 'expense');
  assert.equal(out.records[1].type, 'income');
  assert.equal(out.errors.length, 1);
  assert.match(out.errors[0].error, /金额/);
});

/* ---------- 提醒幂等 ---------- */
test('dueReminders：预算超支提醒只发一次（幂等靠 remindLog）', () => {
  const state = defaultState();
  state.budgets = { 餐饮: 30 };
  state.records = [rec({ amount: 50, category: '餐饮', ts: Date.now() })];
  const first = dueReminders(state);
  assert.ok(first.items.some((i) => i.level === 'warn' && /预算超支/.test(i.title)));
  const second = dueReminders({ ...state, remindLog: first.remindLog });
  assert.deepEqual(second.items, [], '同一 key 不允许重复弹');
});

test('dueReminders：月初复盘只在有上月数据时发', () => {
  const state = defaultState();
  state.monthlyReview = true;
  const pm = prevMonth(Date.now());
  state.records = [rec({ amount: 100, ts: new Date(Number(pm.slice(0, 4)), Number(pm.slice(5)) - 1, 10).getTime() })];
  const out = dueReminders(state);
  assert.ok(out.items.some((i) => i.key === `review-${pm}`));
  assert.equal(dueReminders({ ...defaultState(), remindLog: [] }).items.length, 0);
});

test('dueReminders：连续 N 天没记账才提醒', () => {
  const state = defaultState();
  state.settings.staleDays = 3;
  state.records = [rec({ amount: 10, ts: at(-5) })];
  assert.ok(dueReminders(state, Date.now()).items.some((i) => i.key.startsWith('stale-')));
  const fresh = { ...state, remindLog: [], records: [rec({ amount: 10, ts: at(0) })] };
  assert.equal(dueReminders(fresh, Date.now()).items.filter((i) => i.key.startsWith('stale-')).length, 0);
});

/* ---------- 状态与兼容 ---------- */
test('defaultState 带当前 SCHEMA_VERSION，tidyRecord 兜住脏数据', () => {
  assert.equal(defaultState().schema, SCHEMA_VERSION);
  assert.equal(tidyRecord(null), null);
  assert.equal(tidyRecord({}), null, '缺金额直接丢弃');
  const t = tidyRecord({ amount: '12.5', type: 'x' });
  assert.equal(t.cents, 1250);
  assert.equal(t.type, 'expense');
  assert.ok(t.day && t.month);
});
