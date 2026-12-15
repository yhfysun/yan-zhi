// ledger_* 工具自测：工具与面板共用同一套领域函数，口径不许分叉。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { personalLedgerModule, TOOLS } from './index.js';

const DIR = path.dirname(fileURLToPath(import.meta.url));

function makeCtx() {
  const store = new Map();
  const registered = [];
  return {
    store,
    registered,
    ctx: {
      storage: {
        get: async (k) => store.get(k),
        set: async (k, v) => { store.set(k, JSON.parse(JSON.stringify(v))); },
        delete: async (k) => store.delete(k),
      },
      registerTool: (t) => registered.push(t),
      registerBackendRoute: () => {},
      log: () => {},
    },
  };
}

async function boot() {
  const h = makeCtx();
  personalLedgerModule.activate(h.ctx);
  await new Promise((r) => setTimeout(r, 10));
  const byName = Object.fromEntries(TOOLS.map((t) => [t.name, t]));
  const run = async (name, args) => {
    const out = await byName[name].execute(args || {}, {});
    return JSON.parse(out.content[0].text);
  };
  return { ...h, run, byName, cleanup: () => personalLedgerModule.deactivate() };
}

test('工具返回 MCP 风格 content（宿主按此喂回模型）', async () => {
  const { byName } = await boot();
  const raw = await byName.ledger_list.execute({}, {});
  assert.ok(Array.isArray(raw.content) && typeof raw.content[0].text === 'string');
  assert.doesNotThrow(() => JSON.parse(raw.content[0].text));
});

test('工具集与 manifest.contributes.tools 完全对齐（漏声明=模型看不见，多声明=假入口）', () => {
  const m = JSON.parse(fs.readFileSync(path.join(DIR, '..', 'manifest.json'), 'utf8'));
  const declared = m.contributes.tools;
  const implemented = TOOLS.map((t) => t.name);
  assert.deepEqual([...implemented].sort(), [...declared].sort());
  assert.deepEqual(registeredDup(), [], '不能有重复工具名');
});
function registeredDup() {
  const names = TOOLS.map((t) => t.name);
  return names.filter((n, i) => names.indexOf(n) !== i);
}

test('每个工具都有 description 与合法 inputSchema，required 字段确实在 properties 里', () => {
  for (const t of TOOLS) {
    assert.ok(t.description && t.description.length > 8, t.name + ' 缺说明');
    assert.equal(t.inputSchema.type, 'object');
    const props = t.inputSchema.properties || {};
    for (const r of t.inputSchema.required || []) assert.ok(props[r], `${t.name}.required 引用了未声明字段 ${r}`);
    for (const [k, v] of Object.entries(props)) {
      assert.ok(v.type, `${t.name}.${k} 缺 type`);
      if (v.enum) assert.ok(Array.isArray(v.enum) && v.enum.length, `${t.name}.${k} enum 非法`);
    }
    assert.equal(typeof t.execute, 'function');
  }
});

test('ledger_add：一句话直接入账，全本地（这条通过 = 断网可用）', async () => {
  const { run, store, cleanup } = await boot();
  const r = await run('ledger_add', { text: '中午吃饭35' });
  assert.equal(r.ok, true);
  assert.match(r.message, /支出 35\.00 元 · 餐饮/);
  assert.equal(r.record.cents, undefined, '对外只给「元」，不把内部「分」口径漏给模型');
  assert.equal(r.record.amount, 35);
  assert.ok(r.hint, '要提示怎么撤销');
  assert.ok(store.has('records'), '确实落盘');
  cleanup();
});

test('ledger_add：结构化字段也认，转账缺 toAccount 明确报错', async () => {
  const { run, cleanup } = await boot();
  const ok = await run('ledger_add', { type: 'income', amount: 8000, category: '工资', account: '储蓄卡' });
  assert.equal(ok.ok, true);
  const bad = await run('ledger_add', { type: 'transfer', amount: 1000, account: '储蓄卡' });
  assert.equal(bad.ok, false);
  assert.match(bad.error, /toAccount/);
  const good = await run('ledger_add', { type: 'transfer', amount: 1000, account: '储蓄卡', toAccount: '信用卡' });
  assert.equal(good.ok, true);
  cleanup();
});

test('ledger_list → 拿到 id，供 update/delete 接力', async () => {
  const { run, cleanup } = await boot();
  await run('ledger_add', { text: '午饭35' });
  await run('ledger_add', { text: '打车20' });
  const l = await run('ledger_list', { limit: 10 });
  assert.equal(l.count, 2);
  assert.equal(l.expense, 55);
  assert.ok(l.items[0].id);
  assert.equal(typeof l.items[0].amount, 'number');
  cleanup();
});

test('ledger_query：按分类聚合，回答「这月餐饮花了多少」', async () => {
  const { run, cleanup } = await boot();
  await run('ledger_add', { amount: 35, category: '餐饮' });
  await run('ledger_add', { amount: 15, category: '餐饮' });
  await run('ledger_add', { amount: 200, category: '购物' });
  const q = await run('ledger_query', { groupBy: 'category' });
  const food = q.groups.find((g) => g.key === '餐饮');
  assert.equal(food.expense, 50);
  assert.equal(q.total.expense, 250);
  assert.equal(q.total.count, 3);
  cleanup();
});

test('ledger_report：digest 是能直接回给用户的一句人话', async () => {
  const { run, cleanup } = await boot();
  await run('ledger_add', { amount: 1200, category: '购物', note: '新手机' });
  await run('ledger_add', { type: 'income', amount: 9000, category: '工资' });
  const r = await run('ledger_report', {});
  assert.equal(r.ok, true);
  assert.match(r.digest, /支出 1,200\.00 元/);
  assert.match(r.digest, /收入 9,000\.00 元/);
  assert.equal(r.expense, 1200);
  assert.equal(r.topExpenseCategories[0].category, '购物');
  assert.ok(Array.isArray(r.balances));
  const full = await run('ledger_report', { full: true });
  assert.ok(full.raw.topExpenses[0].amount, 'full 模式给明细');
  cleanup();
});

test('ledger_update / ledger_delete / ledger_restore 闭环', async () => {
  const { run, cleanup } = await boot();
  const a = await run('ledger_add', { text: '午饭35' });
  const u = await run('ledger_update', { id: a.record.id, amount: 42 });
  assert.equal(u.record.amount, 42);
  const d = await run('ledger_delete', { id: a.record.id });
  assert.equal(d.ok, true);
  assert.equal(d.restorable, true);
  const empty = await run('ledger_list', {});
  assert.equal(empty.count, 0);
  const rs = await run('ledger_restore', { id: a.record.id });
  assert.equal(rs.ok, true);
  assert.equal((await run('ledger_list', {})).count, 1);
  cleanup();
});

test('彻底删除必须二次确认（不可逆动作不许模型自己拍板）', async () => {
  const { run, cleanup } = await boot();
  const a = await run('ledger_add', { text: '午饭35' });
  const no = await run('ledger_delete', { id: a.record.id, hard: true });
  assert.equal(no.ok, false);
  assert.match(no.error, /confirmed/);
  assert.equal((await run('ledger_list', {})).count, 1, '未确认不得删除');
  const yes = await run('ledger_delete', { id: a.record.id, hard: true, confirmed: true });
  assert.equal(yes.ok, true);
  assert.equal((await run('ledger_list', {})).count, 0);
  cleanup();
});

test('工具入参脏值不炸进程：空对象/未知 id/非数字金额都要有体面返回', async () => {
  const { run, cleanup } = await boot();
  assert.equal((await run('ledger_add', {})).ok, false);
  assert.equal((await run('ledger_add', { amount: '很多' })).ok, false);
  assert.equal((await run('ledger_update', {})).ok, false);
  assert.equal((await run('ledger_update', { id: 'nope', amount: 1 })).ok, false);
  assert.equal((await run('ledger_delete', {})).ok, false);
  assert.equal((await run('ledger_restore', { id: 'nope' })).ok, false);
  assert.equal((await run('ledger_list', { month: '坏月份' })).ok, true, '过滤条件宽进：给不了就不过滤');
  cleanup();
});

test('工具与路由共用领域层：agent 记的账，面板报表立刻看到', async () => {
  const h = makeCtx();
  personalLedgerModule.activate(h.ctx);
  let mount = null;
  personalLedgerModule.activate({ ...h.ctx, registerBackendRoute: (fn) => { mount = fn; } });
  await new Promise((r) => setTimeout(r, 10));
  const routes = {};
  const res = () => { const o = { code: 200, body: null, status(c) { o.code = c; return o; }, json(d) { o.body = d; return o; }, send(d) { o.body = d; return o; }, setHeader() {} }; return o; };
  mount({ get: (p, fn) => { routes['GET ' + p] = fn; }, post: (p, fn) => { routes['POST ' + p] = fn; }, put: () => {}, patch: () => {}, delete: () => {} });
  const byName = Object.fromEntries(TOOLS.map((t) => [t.name, t]));
  await byName.ledger_add.execute({ text: '午饭35' }, {});
  const r = res();
  await routes['GET /report']({ query: {}, body: {}, params: {} }, r);
  assert.equal(r.body.data.report.summary.expense, 3500, '同一份账，两个入口口径必须一致');
  personalLedgerModule.deactivate();
});
