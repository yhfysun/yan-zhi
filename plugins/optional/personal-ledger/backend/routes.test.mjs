// 后端路由自测（假 express app + 假 ctx.storage，不联网、不碰主库）。
// 跑法：node --test plugins/optional/personal-ledger/backend
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { personalLedgerModule } from './index.js';

const DIR = path.dirname(fileURLToPath(import.meta.url));

/* 复刻 core 的 VALID_PERMS（packages/core/src/plugin/permissions.ts / manifest.ts:17）。
   清单里出现表外权限会让 validateManifest **抛错**并中断整个插件系统初始化 → 所有插件路由 404。 */
const VALID_PERMS = ['fs', 'shell', 'git', 'db', 'network', 'clipboard', 'desktop-input', 'desktop-shell', 'llm', 'data-contracts', 'remote-shell', 'shop-write'];
const CONTRIB_KEYS = ['tools', 'themes', 'layouts', 'sidebar', 'routes', 'settingsTabs', 'chatEnhancers', 'backendRoutes', 'commands', 'playbooks', 'mode', 'windows', 'reminders'];

function makeCtx(existingStore) {
  const store = existingStore || new Map();
  let mount = null;
  const tools = [];
  const ctx = {
    storage: {
      get: async (k) => store.get(k),
      set: async (k, v) => { store.set(k, JSON.parse(JSON.stringify(v))); },
      delete: async (k) => { store.delete(k); },
    },
    registerTool: (t) => { tools.push(t); },
    registerBackendRoute: (fn) => { mount = fn; },
    log: () => {},
  };
  return { ctx, getMount: () => mount, tools, store };
}

function makeApp() {
  const routes = {};
  const def = (m) => (p, h) => { routes[m + ' ' + p] = h; };
  return { routes, app: { get: def('GET'), post: def('POST'), patch: def('PATCH'), put: def('PUT'), delete: def('DELETE') } };
}

function res() {
  const r = { code: 200, body: null, headers: {}, status(c) { r.code = c; return r; }, json(d) { r.body = d; return r; }, send(d) { r.body = d; return r; }, setHeader(k, v) { r.headers[k] = v; } };
  return r;
}

/** 起一次「进程」：activate + 挂路由。传 store 可复用磁盘（模拟重启）。 */
async function setup(existingStore) {
  const { ctx, getMount, store, tools } = makeCtx(existingStore);
  personalLedgerModule.activate(ctx);
  const { app, routes } = makeApp();
  getMount()(app);
  await new Promise((r) => setTimeout(r, 10));
  const call = async (key, req = {}) => {
    const r = res();
    await routes[key](Object.assign({ query: {}, params: {}, body: {} }, req), r);
    return r;
  };
  return { routes, call, store, tools, cleanup: () => personalLedgerModule.deactivate() };
}

/* ---------------- 清单守门（防 validateManifest 抛错地雷） ---------------- */

test('manifest：kebab id / 权限白名单 / engine / windows entry 合规', () => {
  const m = JSON.parse(fs.readFileSync(path.join(DIR, '..', 'manifest.json'), 'utf8'));
  assert.equal(m.id, 'personal-ledger');
  assert.match(m.id, /^[a-z][a-z0-9-]*$/);
  assert.ok(m.name && m.version);
  assert.match(m.engine, /^(\^|~|>=?)?\d+\.\d+(\.\d+)?/);
  for (const p of m.permissions || []) assert.ok(VALID_PERMS.includes(p), `未知权限会被 validateManifest 拒绝: ${p}`);
  assert.deepEqual(m.permissions, [], '离线内核不该申请任何权限');
  for (const k of Object.keys(m.contributes)) assert.ok(CONTRIB_KEYS.includes(k), `未知贡献点 ${k} 不会被宿主识别`);
  for (const w of m.contributes.windows || []) {
    assert.match(w.id, /^[a-z][a-z0-9-]*$/);
    assert.ok(w.label);
    assert.match(w.entry, /^(?!\/)(?!.*\.\.).*\.html?$/i, 'entry 必须是包内相对 html');
    assert.ok(['desktop', 'overlay', 'normal'].includes(w.placement));
    const file = path.join(DIR, '..', w.entry);
    assert.ok(fs.existsSync(file), `入口文件不存在：${w.entry}`);
    for (const key of Object.keys(w.rect || {})) assert.ok(['x', 'y', 'w', 'h'].includes(key));
  }
  // 前端引用的文件必须真实存在（缺一就是白屏）
  for (const f of ['frontend/panel.html', 'frontend/panel.mjs', 'frontend/charts.js', 'frontend/settings.html', 'frontend/settings.mjs']) {
    assert.ok(fs.existsSync(path.join(DIR, '..', f)), `缺文件 ${f}`);
  }
  // html 里引用的相对脚本必须存在
  const html = fs.readFileSync(path.join(DIR, '..', 'frontend', 'panel.html'), 'utf8');
  for (const m2 of html.matchAll(/src="\.\/([^"]+)"/g)) assert.ok(fs.existsSync(path.join(DIR, '..', 'frontend', m2[1])), `panel.html 引了不存在的 ${m2[1]}`);
});

test('后端零联网、零模型：只用 node:crypto 与 ../shared（离线免费的硬承诺，写进测试防回归）', () => {
  const src = fs.readFileSync(path.join(DIR, 'index.js'), 'utf8');
  assert.doesNotMatch(src, /\bfetch\s*\(|XMLHttpRequest|https?:\/\//, '后端不得联网');
  assert.doesNotMatch(src, /node:(http|https|net|dns|tls)/, '不得开网络模块');
  assert.doesNotMatch(src, /runReadContract|__YZ_SERVER_HOST__|llm|chatCompletions|modelProvider/i, '不得调用大模型');
  assert.doesNotMatch(src, /node:fs|node:path|writeFile|createWriteStream/, '不写文件系统，持久化只走 ctx.storage');
  for (const m of src.matchAll(/from\s+['"]([^'"]+)['"]/g)) {
    assert.ok(m[1].startsWith('.') || m[1] === 'node:crypto', `只允许相对引入或 node:crypto，收到 ${m[1]}`);
  }
});

/* ---------------- 断网红线 ---------------- */

test('★ 断网红线：全程不调模型也能记 3 笔、出报表、重开还在', async () => {
  const { call, store, cleanup } = await setup();
  for (const text of ['午饭35', '打车20', '昨天工资8000']) {
    const r = await call('POST /records', { body: { text, source: 'rule' } });
    assert.equal(r.code, 200, JSON.stringify(r.body));
    assert.ok(r.body.data.record.id);
  }
  const rep = await call('GET /report');
  assert.equal(rep.code, 200);
  assert.equal(rep.body.data.report.summary.count, 3);
  assert.equal(rep.body.data.report.summary.expense, 5500);
  assert.equal(rep.body.data.report.summary.income, 800000);
  assert.match(rep.body.data.digest, /支出 55\.00 元/);

  // 重开进程：deactivate 清空内存态，仅靠 store 里已落盘的数据恢复
  personalLedgerModule.deactivate();
  const second = await setupWithStore(store);
  const st = await second.call('GET /state');
  assert.equal(st.body.data.totalRecords, 3, '重启后记录必须在');
  assert.equal(st.body.data.report.summary.expense, 5500);
  second.cleanup();
  cleanup();
});

async function setupWithStore(store) { return setup(store); }

/* ---------------- 记账主流程 ---------------- */

test('POST /records：结构化字段与一句话都能入账，返回规范化结果', async () => {
  const { call, cleanup } = await setup();
  const a = await call('POST /records', { body: { type: 'expense', amount: 35, category: '餐饮', account: '微信零钱', note: '午饭' } });
  assert.equal(a.code, 200);
  assert.equal(a.body.data.record.cents, 3500);
  const b = await call('POST /records', { body: { text: '前天奶茶18' } });
  assert.equal(b.body.data.record.category, '餐饮');
  assert.equal(b.body.data.record.cents, 1800);
  const bad = await call('POST /records', { body: { type: 'expense', amount: 0 } });
  assert.equal(bad.code, 400);
  cleanup();
});

test('转账缺对方账户 → 400，不落半条', async () => {
  const { call, cleanup } = await setup();
  const r = await call('POST /records', { body: { type: 'transfer', amount: 1000, account: '储蓄卡' } });
  assert.equal(r.code, 400);
  assert.match(r.body.error, /toAccount/);
  const list = await call('GET /records');
  assert.equal(list.body.data.total, 0);
  cleanup();
});

test('PATCH /records：改金额走 amount（元），报表随之变', async () => {
  const { call, cleanup } = await setup();
  const a = await call('POST /records', { body: { amount: 35, category: '餐饮' } });
  const id = a.body.data.record.id;
  const u = await call('PATCH /records/:id', { params: { id }, body: { amount: 88.8 } });
  assert.equal(u.code, 200);
  assert.equal(u.body.data.record.cents, 8880);
  assert.equal(u.body.data.before.cents, 3500, '要回带改前快照，便于撤销');
  const rep = await call('GET /report');
  assert.equal(rep.body.data.report.summary.expense, 8880);
  cleanup();
});

test('DELETE 默认软删，可 restore；purge 才物理清除', async () => {
  const { call, cleanup } = await setup();
  const a = await call('POST /records', { body: { amount: 35 } });
  const id = a.body.data.record.id;
  const d = await call('DELETE /records/:id', { params: { id } });
  assert.equal(d.code, 200);
  assert.equal(d.body.data.restorable, true);
  const live = await call('GET /records');
  assert.equal(live.body.data.total, 0, '软删不进有效列表');
  const trash = await call('GET /records', { query: { deleted: '1' } });
  assert.equal(trash.body.data.total, 1);
  const rep = await call('GET /report');
  assert.equal(rep.body.data.report.summary.expense, 0, '软删不得进报表');
  await call('POST /records/restore', { body: { ids: [id] } });
  assert.equal((await call('GET /records')).body.data.total, 1);
  await call('DELETE /records/:id', { params: { id } });
  await call('POST /records/purge');
  const gone = await call('GET /records', { query: { deleted: '1' } });
  assert.equal(gone.body.data.total, 0);
  cleanup();
});

test('GET /records 过滤口径与统计一致', async () => {
  const { call, cleanup } = await setup();
  await call('POST /records', { body: { amount: 35, category: '餐饮', account: '微信零钱' } });
  await call('POST /records', { body: { amount: 200, category: '购物', account: '信用卡' } });
  await call('POST /records', { body: { type: 'income', amount: 8000, category: '工资', account: '储蓄卡' } });
  const exp = await call('GET /records', { query: { type: 'expense' } });
  assert.equal(exp.body.data.summary.expense, 23500);
  assert.equal(exp.body.data.summary.income, 0);
  const byAcc = await call('GET /records', { query: { account: '信用卡' } });
  assert.equal(byAcc.body.data.total, 1);
  const q = await call('GET /records', { query: { q: '工资' } });
  assert.equal(q.body.data.total, 1);
  cleanup();
});

/* ---------------- 解析 / 批量 / 导入导出 ---------------- */

test('POST /parse 是纯本地的：给一句话返回结构化预览，不写库', async () => {
  const { call, store, cleanup } = await setup();
  const r = await call('POST /parse', { body: { text: '中午吃饭35' } });
  assert.equal(r.body.data.ok, true);
  assert.equal(r.body.data.parts.amount, 35);
  assert.equal(r.body.data.confidence, 'full');
  assert.ok(!store.has('records'), '预览不许落库');
  cleanup();
});

test('POST /records/bulk：粘贴多行先 dryRun 再入账', async () => {
  const { call, cleanup } = await setup();
  const text = '午饭35\n打车20\n奶茶18\n今天心情很好';
  const dry = await call('POST /records/bulk', { body: { text, dryRun: true } });
  assert.equal(dry.body.data.willAdd, 3);
  assert.equal((await call('GET /records')).body.data.total, 0, 'dryRun 不许写');
  const go = await call('POST /records/bulk', { body: { text } });
  assert.equal(go.body.data.added.length, 3);
  cleanup();
});

test('CSV 导出→导入闭环：重复行自动跳过（微信账单常见重复）', async () => {
  const { call, cleanup } = await setup();
  await call('POST /records', { body: { amount: 35, category: '餐饮', note: '午饭' } });
  const csv = (await call('GET /export.csv')).body;
  assert.match(csv, /午饭/);
  assert.match(csv, /日期,时间,类型,金额/, '表头齐全才能被 Excel/再次导入认账');
  const dry = await call('POST /import', { body: { csv, dryRun: true } });
  assert.equal(dry.body.data.duplicated, 1, '同账本重复必须识别出来');
  assert.equal(dry.body.data.willAdd, 0);
  const other = await call('POST /import', { body: { csv: '日期,类型,金额,分类,账户,备注\n2026-11-01,支出,66,餐饮,微信零钱,火锅', dryRun: false } });
  assert.equal(other.body.data.added, 1);
  cleanup();
});

test('JSON 备份导出带 schema 版本，换机能还原（离线的唯一迁移通道）', async () => {
  const { call, cleanup } = await setup();
  await call('POST /records', { body: { amount: 35 } });
  const r = await call('GET /export.json');
  assert.equal(r.body.app, 'personal-ledger');
  assert.ok(r.body.schema >= 1);
  assert.equal(r.body.records.length, 1);
  const back = await call('POST /import', { body: { json: r.body, dryRun: true } });
  assert.equal(back.body.data.duplicated, 1);
  cleanup();
});

/* ---------------- 配置 / 预算 / 提醒 ---------------- */

test('PUT /categories：清空会被拒绝，改完立即影响推断', async () => {
  const { call, cleanup } = await setup();
  assert.equal((await call('PUT /categories', { body: { categories: [] } })).code, 400);
  const r = await call('PUT /categories', { body: { categories: [{ name: '猫粮', kind: 'expense', color: '#f00', keywords: ['猫'] }, { name: '工资', kind: 'income' }] } });
  assert.equal(r.body.data.categories.length, 2);
  const p = await call('POST /parse', { body: { text: '买猫罐头88' } });
  assert.equal(p.body.data.parts.category, '猫粮');
  cleanup();
});

test('PUT /accounts 初始余额进入余额报表', async () => {
  const { call, cleanup } = await setup();
  await call('PUT /accounts', { body: { accounts: [{ name: '储蓄卡', kind: 'bank', initial: 5000 }, { name: '现金', kind: 'cash', initial: 100 }] } });
  await call('POST /records', { body: { amount: 300, account: '储蓄卡', category: '购物' } });
  const b = await call('GET /balances');
  const map = Object.fromEntries(b.body.data.balances.map((x) => [x.account, x.cents]));
  assert.equal(map['储蓄卡'], 470000);
  assert.equal(map['现金'], 10000);
  cleanup();
});

test('预算：PUT /budgets 后 /budgets 报超支，归一化吃掉脏值', async () => {
  const { call, cleanup } = await setup();
  await call('POST /records', { body: { amount: 200, category: '餐饮' } });
  const r = await call('PUT /budgets', { body: { budgets: { 餐饮: 100, 交通: 'x', 坏: -5 } } });
  assert.deepEqual(r.body.data.budgets, { 餐饮: 100 });
  const g = await call('GET /budgets');
  const row = g.body.data.status.find((x) => x.category === '餐饮');
  assert.equal(row.over, true);
  assert.equal(row.used - row.limit, 10000);
  cleanup();
});

test('设置：阈值改动会重置同类提醒，不会把无关提醒清掉', async () => {
  const { call, cleanup } = await setup();
  await call('POST /records', { body: { amount: 200, category: '餐饮' } });
  await call('PUT /budgets', { body: { budgets: { 餐饮: 100 } } });
  const first = await call('POST /reminders/drain');
  assert.ok(first.body.data.items.some((i) => /预算超支/.test(i.title)));
  const again = await call('POST /reminders/drain');
  assert.deepEqual(again.body.data.items, [], '同一条不重复弹');
  await call('PUT /settings', { body: { budgetWarn: 0.5 } });
  const after = await call('POST /reminders/drain');
  assert.ok(after.body.data.items.length >= 1, '调低阈值后允许重新提醒');
  cleanup();
});

test('月度复盘提醒文案含金额，可直接朗读', async () => {
  const { call, cleanup } = await setup();
  const prev = new Date();
  prev.setMonth(prev.getMonth() - 1, 5);
  await call('POST /records', { body: { amount: 1200, category: '餐饮', ts: prev.getTime() } });
  const out = await call('POST /reminders/drain');
  const review = out.body.data.items.find((i) => i.key.startsWith('review-'));
  assert.ok(review, '应有上月复盘');
  assert.match(review.text, /支出 1,200\.00 元/);
  cleanup();
});

/* ---------------- 待确认（识图通道 P1） ---------------- */

test('POST /pending 只生成待确认项，confirm 后才入账', async () => {
  const { call, store, cleanup } = await setup();
  const p = await call('POST /pending', { body: { items: [{ type: 'expense', amount: 45, category: '餐饮', account: '微信零钱', note: '截图识别', source: 'screenshot' }] } });
  assert.equal(p.body.data.count, 1);
  assert.ok(!store.has('records'), '待确认阶段绝不写账本');
  const out = await call('POST /pending/confirm', { body: {} });
  assert.equal(out.body.data.added, 1);
  assert.equal((await call('GET /records')).body.data.total, 1);
  cleanup();
});

test('pending/discard 丢弃候选，不留残渣', async () => {
  const { call, cleanup } = await setup();
  const p = await call('POST /pending', { body: { record: { amount: 9, category: '其他' } } });
  await call('POST /pending/discard', { body: { ids: p.body.data.items.map((x) => x.pendingId) } });
  assert.equal((await call('GET /pending')).body.data.items.length, 0);
  cleanup();
});

/* ---------------- 越界与容量 ---------------- */

test('未知 id 改/删 → 404/400，不炸', async () => {
  const { call, cleanup } = await setup();
  assert.equal((await call('PATCH /records/:id', { params: { id: 'nope' }, body: { amount: 1 } })).code, 400);
  assert.equal((await call('DELETE /records/:id', { params: { id: 'nope' } })).code, 404);
  cleanup();
});

test('reset 需要明确确认串', async () => {
  const { call, cleanup } = await setup();
  await call('POST /records', { body: { amount: 35 } });
  assert.equal((await call('POST /reset', { body: {} })).code, 400);
  const r = await call('POST /reset', { body: { confirmed: 'DELETE' } });
  assert.equal(r.body.data.removed, 1);
  assert.equal((await call('GET /records')).body.data.total, 0);
  cleanup();
});
