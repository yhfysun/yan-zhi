// shared/parse.js 单测：本地规则识别（离线、零模型）的能与不能。
// ★ 这里的「不能解析」用例和「能解析」同样重要：
//   规则层宁可 missing 也不能猜错金额/猜错类型——错记一笔账比记不了更伤信任。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { cnToNumber, extractAmount, extractDate, parseOne, parseMulti, toRecord } from './parse.js';
import { defaultState, monthKey } from './model.js';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const ST = { categories: defaultState().categories, accounts: defaultState().accounts };
const NOON = new Date(2026, 11, 14, 12, 0).getTime();
const opt = (extra) => Object.assign({ now: NOON }, ST, extra || {});

test('parse.js 零依赖：只用相对 import（可选插件原样拷进 builtin，不能引包）', () => {
  const src = fs.readFileSync(path.join(DIR, 'parse.js'), 'utf8');
  for (const m of src.matchAll(/from\s+['"]([^'"]+)['"]/g)) {
    assert.ok(m[1].startsWith('.'), `必须相对引入，收到: ${m[1]}`);
  }
  assert.doesNotMatch(src, /\bfetch\s*\(|XMLHttpRequest|https?:\/\/|require\s*\(/, '规则层绝不联网');
});

/* ---------- 中文数字 ---------- */
test('cnToNumber 覆盖记账常见量级', () => {
  assert.equal(cnToNumber('三十五'), 35);
  assert.equal(cnToNumber('一百二十'), 120);
  assert.equal(cnToNumber('两千'), 2000);
  assert.equal(cnToNumber('三万五'), 35000);
  assert.equal(cnToNumber('88.5'), 88.5);
  assert.equal(cnToNumber('苹果'), null);
});

/* ---------- 金额 ---------- */
test('extractAmount 认阿拉伯数字、单位后缀、k/万', () => {
  assert.equal(extractAmount('午饭35').cents, 3500);
  assert.equal(extractAmount('打车 35.5 元').cents, 3550);
  assert.equal(extractAmount('买了1.2k的键盘').cents, 120000, 'k＝千，不是万');
  assert.equal(extractAmount('工资3w').cents, 300000, 'w＝万（口语写法）');
  assert.equal(extractAmount('工资8000').cents, 800000);
  assert.equal(extractAmount('三十五块钱').cents, 3500);
  assert.equal(extractAmount('午饭三十五').cents, 3500);
});

test('extractAmount 没有金额就返回 null，绝不瞎猜', () => {
  assert.equal(extractAmount('今天吃饭了'), null);
  assert.equal(extractAmount(''), null);
});

/* ---------- 日期 ---------- */
test('extractDate 支持今天/昨天/前天/N天前/周几/具体日期', () => {
  const d = (r) => new Date(r.ts).getDate();
  assert.equal(d(extractDate('今天午饭35', NOON)), 14);
  assert.equal(d(extractDate('昨天工资8000', NOON)), 13);
  assert.equal(d(extractDate('前天买牛奶12', NOON)), 12);
  assert.equal(d(extractDate('3天前充话费50', NOON)), 11);
  assert.equal(d(extractDate('12月1日交了房租2000', NOON)), 1);
  assert.equal(d(extractDate('2026-11-20 还款3000', NOON)), 20);
  assert.equal(extractDate('午饭35', NOON).ts, NOON, '没提日期就是现在');
});

test('extractDate 说「12月20日」而现在是 1 月 → 判为去年（记账不会记到未来）', () => {
  const jan = new Date(2026, 0, 10).getTime();
  const r = extractDate('12月20日请客500', jan);
  assert.equal(new Date(r.ts).getFullYear(), 2025);
});

/* ---------- 一句话解析 ---------- */
test('「中午吃饭35」→ 支出 / 餐饮 / 35 元 / 完整置信', () => {
  const r = parseOne('中午吃饭35', opt());
  assert.equal(r.ok, true);
  assert.equal(r.confidence, 'full');
  assert.equal(r.parts.type, 'expense');
  assert.equal(r.parts.amount, 35);
  assert.equal(r.parts.category, '餐饮');
  assert.equal(r.parts.month, monthKey(NOON));
});

test('「昨天工资8000」→ 收入 / 工资 / 昨天', () => {
  const r = parseOne('昨天工资8000', opt());
  assert.equal(r.parts.type, 'income');
  assert.equal(r.parts.category, '工资');
  assert.equal(new Date(r.parts.ts).getDate(), 13);
});

test('「打车30」命中交通，「微信」命中账户', () => {
  const r = parseOne('打车30 微信支付', opt());
  assert.equal(r.parts.category, '交通');
  assert.equal(r.parts.account, '微信零钱');
});

test('「给妈转了1000」→ 转账，并明确要求补对方账户', () => {
  const r = parseOne('给妈转了1000', opt());
  assert.equal(r.ok, true);
  assert.equal(r.parts.type, 'transfer');
  assert.ok(r.missing.includes('toAccount'), '转账缺对方账户必须标出来');
  assert.equal(r.confidence, 'partial');
});

test('没金额 → confidence none，hint 让人补金额（不猜）', () => {
  const r = parseOne('今天午饭吃得很开心', opt());
  assert.equal(r.ok, false);
  assert.equal(r.confidence, 'none');
  assert.match(r.hint, /金额/);
});

test('「记账：」前缀、「买」等动词不影响金额抽取', () => {
  assert.equal(parseOne('记账：午饭35', opt()).parts.amount, 35);
  assert.equal(parseOne('买咖啡28.5', opt()).parts.amount, 28.5);
  assert.equal(parseOne('买咖啡28.5', opt()).parts.category, '餐饮');
});

test('备注清洗掉金额与日期，留下人话', () => {
  const r = parseOne('昨天请同事吃火锅350', opt());
  assert.doesNotMatch(r.parts.note, /350/);
  assert.doesNotMatch(r.parts.note, /昨天/);
  assert.match(r.parts.note, /火锅/);
});

/* ---------- 转成可落库记录 ---------- */
test('parseOne → toRecord 直通（与面板手录走同一套校验）', () => {
  const p = parseOne('中午吃饭35', opt());
  const r = toRecord(p, opt());
  assert.equal(r.ok, true);
  assert.equal(r.record.cents, 3500);
  assert.equal(r.record.source, 'rule');
  assert.ok(r.record.id);
});

test('转账缺对方账户 → toRecord 明确失败，不会写出半条记录', () => {
  const p = parseOne('给妈转了1000', opt());
  const r = toRecord(Object.assign({}, p, { parts: Object.assign({}, p.parts, { toAccount: '' }) }), opt());
  assert.equal(r.ok, false);
  assert.match(r.error, /toAccount/);
});

test('转账补齐对方账户后可入账', () => {
  const p = parseOne('给妈转了1000', opt());
  const r = toRecord(Object.assign({}, p, { parts: Object.assign({}, p.parts, { toAccount: '储蓄卡', account: '微信零钱' }) }), opt());
  assert.equal(r.ok, true);
  assert.equal(r.record.toAccount, '储蓄卡');
});

/* ---------- 多行账单粘贴 ---------- */
test('parseMulti 逐行识别，坏行回报原因不整体失败', () => {
  const out = parseMulti('午饭35\n昨天打车20\n今天心情不错\n奶茶18', opt());
  assert.equal(out.total, 4);
  assert.equal(out.parsed.length, 3);
  assert.equal(out.skipped.length, 1);
  assert.match(out.skipped[0].reason, /金额/);
});

test('parseMulti 支持分号分隔（微信账单常挤在一行）', () => {
  const out = parseMulti('地铁6元；公交2元；', opt());
  assert.equal(out.parsed.length, 2);
  assert.equal(out.parsed[0].parts.amount, 6);
});
