// free-ai-quota 后端自测（假 express app + 假 ctx.storage，无网络、不碰主库）。
// 跑法：node --test  （从插件目录或仓库根均可）
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { freeAiQuotaModule } from './index.js';
import { SEED_CHANNELS, SEED_VERSION } from './channels.data.mjs';

const DIR = path.dirname(fileURLToPath(import.meta.url));

/* 复刻 core 的 VALID_PERMS（见 packages/core/src/plugin/permissions.ts:17 / manifest.ts:17）。
   清单里若出现表外的权限，真实 validateManifest 会抛错并中断整个插件系统初始化（手册 §4 地雷），
   这里作为守门测试挡在提交前。 */
const VALID_PERMS = ['fs', 'shell', 'git', 'db', 'network', 'clipboard', 'desktop-input', 'desktop-shell', 'llm', 'data-contracts', 'remote-shell', 'shop-write'];

function makeCtx() {
  const store = new Map();
  let mount = null;
  const tools = [];
  const ctx = {
    storage: {
      get: async (k) => store.get(k),
      set: async (k, v) => { store.set(k, v); },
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
  const r = {
    code: 200, body: null,
    status(c) { r.code = c; return r; },
    json(d) { r.body = d; return r; },
  };
  return r;
}

async function setup() {
  const { ctx, getMount, store, tools } = makeCtx();
  freeAiQuotaModule.activate(ctx);
  const { app, routes } = makeApp();
  getMount()(app);
  // 等预热种子落地（activate 里是 fire-and-forget）
  await new Promise((r) => setTimeout(r, 20));
  return {
    routes, store, tools,
    cleanup: () => { try { freeAiQuotaModule.deactivate(); } catch { /* ignore */ } },
  };
}

test('manifest：kebab id / 权限白名单 / engine 合法 / windows entry 合规（防 validateManifest 抛错地雷）', () => {
  const m = JSON.parse(fs.readFileSync(path.join(DIR, '..', 'manifest.json'), 'utf8'));
  assert.equal(m.id, 'free-ai-quota');
  assert.match(m.id, /^[a-z][a-z0-9-]*$/);
  assert.ok(typeof m.name === 'string' && m.name);
  assert.ok(typeof m.version === 'string' && m.version);
  for (const p of m.permissions || []) assert.ok(VALID_PERMS.includes(p), `未知权限会被 validateManifest 拒绝: ${p}`);
  if (m.engine !== undefined) assert.match(m.engine, /^(\^|~|>=?)?\d+\.\d+(\.\d+)?/);
  assert.ok(Array.isArray(m.contributes.tools) && m.contributes.tools.includes('query_free_quota'));
  for (const w of m.contributes.windows || []) {
    assert.match(w.id, /^[a-z][a-z0-9-]*$/);
    assert.ok(w.entry && !w.entry.startsWith('/') && !w.entry.includes('..') && /\.html?$/i.test(w.entry), `窗口 entry 必须包内相对 html: ${w.entry}`);
    assert.ok(['desktop', 'overlay', 'normal'].includes(w.placement));
  }
  // P4：应用内入口 —— ui.entry 指向前端 bundle；routes/sidebar 成对；视图键与 bundle 导出一致
  assert.ok(m.ui && m.ui.entry && /\.mjs$/.test(m.ui.entry), 'ui.entry 必须为 bundle .mjs 入口');
  const routes = m.contributes.routes || [];
  const sidebar = m.contributes.sidebar || [];
  assert.ok(routes.length >= 1 && sidebar.length >= 1, 'P4 需要 routes + sidebar');
  for (const r of routes) {
    assert.ok(r.path.startsWith('/') && r.name && r.component, 'route 必须含 path/name/component');
  }
  for (const s of sidebar) {
    assert.match(s.id, /^[a-z][a-z0-9-]*$/);
    assert.ok(routes.some((r) => r.path === s.route), 'sidebar.route 必须是已声明的 route path');
    assert.ok(['desktop', 'mobile', 'web', 'all'].includes(s.when), 'sidebar.when 合法枚举');
  }
  // bundle 默认导出必须覆盖每个 route.component 键（否则路由解析落到 fallback）
  const spa = fs.readFileSync(path.join(DIR, '..', 'frontend', 'spa.mjs'), 'utf8');
  for (const r of routes) assert.ok(spa.includes("'" + r.component + "'"), 'spa.mjs 必须导出视图: ' + r.component);
});

test('种子：激活后 storage 铺底 channels 与 seedVersion，条数 ≥ 20', async () => {
  const { store, cleanup } = await setup();
  try {
    assert.equal(store.get('seedVersion'), SEED_VERSION);
    const list = store.get('channels');
    assert.ok(Array.isArray(list));
    assert.equal(list.length, SEED_CHANNELS.length);
    assert.ok(list.length >= 20, 'P0 至少 20+ 经核验渠道');
    assert.ok(SEED_CHANNELS.every((c) => c.officialUrl && c.verifiedAt && c.status));
  } finally { cleanup(); }
});

test('GET /health 就绪', async () => {
  const { routes, cleanup } = await setup();
  try {
    const r = res();
    await routes['GET /health']({}, r);
    assert.equal(r.code, 200);
    assert.equal(r.body.data.ready, true);
  } finally { cleanup(); }
});

test('GET /stats：渠道计数与省钱估算齐备', async () => {
  const { routes, cleanup } = await setup();
  try {
    const r = res();
    await routes['GET /stats']({}, r);
    const d = r.body.data;
    assert.equal(d.channelCount, SEED_CHANNELS.length);
    assert.ok(d.domesticDirectCount > 0);
    assert.ok(d.freeApiCount > 0);
    assert.ok(d.estimate && d.estimate.personalMonthlyCny > 0);
    assert.ok(typeof d.disclaimer === 'string' && d.disclaimer.length > 0);
  } finally { cleanup(); }
});

test('GET /channels 筛选：国内直连 ∩ 免费API 全命中该属性', async () => {
  const { routes, cleanup } = await setup();
  try {
    const r = res();
    await routes['GET /channels']({ query: { domestic: '1', freeapi: '1' } }, r);
    const { channels } = r.body.data;
    assert.ok(channels.length >= 5, '应有多个国内直连免费API');
    assert.ok(channels.every((c) => c.domesticDirect === true && c.freeApi === true));
    // 列表态应被 summarize 裁掉密钥模板字段（最小暴露）
    assert.ok(channels.every((c) => c.configTemplate === undefined));
  } finally { cleanup(); }
});

test('GET /channels 分类与关键词', async () => {
  const { routes, cleanup } = await setup();
  try {
    const a = res();
    await routes['GET /channels']({ query: { kind: 'compute' } }, a);
    assert.ok(a.body.data.channels.length > 0);
    assert.ok(a.body.data.channels.every((c) => c.kind === 'compute'));

    const b = res();
    await routes['GET /channels']({ query: { q: '智谱' } }, b);
    assert.ok(b.body.data.channels.some((c) => c.id === 'zhipu-glm-flash'));

    const c = res();
    await routes['GET /channels']({ query: { audience: 'student', nocard: '1' } }, c);
    assert.ok(c.body.data.channels.every((x) => x.needCard === false && x.audience.includes('student')));
  } finally { cleanup(); }
});

test('GET /channels/:id：详情含接入模板；未知 id 404', async () => {
  const { routes, cleanup } = await setup();
  try {
    const r = res();
    await routes['GET /channels/:id']({ params: { id: 'zhipu-glm-flash' } }, r);
    assert.equal(r.code, 200);
    assert.ok(r.body.data.channel.configTemplate);
    assert.ok(r.body.data.channel.officialUrl);

    const bad = res();
    await routes['GET /channels/:id']({ params: { id: 'nope' } }, bad);
    assert.equal(bad.code, 404);
  } finally { cleanup(); }
});

test('接入模板：密钥一律占位符，绝不含疑似真实 key', async () => {
  const { routes, cleanup } = await setup();
  try {
    for (const id of ['zhipu-glm-flash', 'aliyun-bailian', 'volc-ark', 'openrouter-free']) {
      const r = res();
      await routes['GET /channels/:id']({ params: { id } }, r);
      const tpl = String(r.body.data.channel.configTemplate || '');
      // 不允许出现疑似真实密钥（连续 20+ 字母数字的 token 形态）
      assert.ok(!/[A-Za-z0-9]{24,}/.test(tpl), `模板疑似含真实密钥: ${id}`);
      assert.ok(tpl.length === 0 || /<[^>]+>|占位|placeholder|ollama/i.test(tpl + r.body.data.channel.configTemplate), `模板应含占位符: ${id}`);
    }
  } finally { cleanup(); }
});

test('query_free_quota 工具：只读、可被智能体调用、返回可执行清单', async () => {
  const { tools, cleanup } = await setup();
  try {
    const t = tools.find((x) => x.name === 'query_free_quota');
    assert.ok(t, '工具已注册');
    assert.ok(t.description && t.inputSchema);
    const out = await t.execute({ domestic: true, freeapi: true }, {});
    assert.ok(Array.isArray(out.content) && out.content[0].type === 'text');
    const data = JSON.parse(out.content[0].text);
    assert.ok(data.channels.length >= 5);
    assert.ok(data.channels.every((c) => c.domesticDirect && c.freeApi));
    assert.ok(data.channels.every((c) => c.configTemplate === undefined), '工具输出不带密钥模板');
    assert.ok(data.disclaimer);
  } finally { cleanup(); }
});

test('POST /admin/reseed：无 confirmed 拒绝；带 confirmed 铺回内置数据', async () => {
  const { routes, store, cleanup } = await setup();
  try {
    // 篡改一条
    const list = (store.get('channels') || []).map((c) => ({ ...c }));
    list[0].status = 'expired';
    await store.set('channels', list);

    const no = res();
    await routes['POST /admin/reseed']({ body: {}, query: {} }, no);
    assert.equal(no.code, 400);

    const yes = res();
    await routes['POST /admin/reseed']({ body: { confirmed: true }, query: {} }, yes);
    assert.equal(yes.code, 200);
    assert.equal(store.get('channels')[0].status, 'active', 'reseed 应覆盖回内置数据');
  } finally { cleanup(); }
});

/* ================= P1~P3 新增功能 ================= */

test('白名单派生：OFFICIAL_DOMAIN_WHITELIST 覆盖全部种子官方主机', async () => {
  const { OFFICIAL_DOMAIN_WHITELIST, hostOfOfficial } = await import('./channels.data.mjs');
  assert.ok(Array.isArray(OFFICIAL_DOMAIN_WHITELIST) && OFFICIAL_DOMAIN_WHITELIST.length >= 15);
  assert.ok(OFFICIAL_DOMAIN_WHITELIST.includes('open.bigmodel.cn'));
  for (const c of SEED_CHANNELS) {
    assert.ok(OFFICIAL_DOMAIN_WHITELIST.includes(hostOfOfficial(c.officialUrl)), '每条官方主机都应在白名单: ' + c.id);
  }
});

test('GET /schedule：有刷新锚点、按 next 升序、含建议文案', async () => {
  const { routes, cleanup } = await setup();
  try {
    const r = res();
    await routes['GET /schedule']({}, r);
    const d = r.body.data;
    assert.ok(Array.isArray(d.items) && d.items.length >= 3, 'modelscope/openrouter/google 三个刷新锚点');
    const hours = d.items.map((x) => x.hoursToNext);
    for (let i = 1; i < hours.length; i++) assert.ok(hours[i] >= hours[i - 1], '按距下次刷新升序');
    assert.ok(d.items.every((x) => typeof x.resetHour === 'number'));
    assert.ok(typeof d.hint === 'string' && d.hint.length > 0);
    assert.ok(d.nextUp && d.freshest);
  } finally { cleanup(); }
});

test('POST /admin/verify（离线）：官方渠道全通过、注入的非官方域名被拦截下架', async () => {
  const { routes, store, cleanup } = await setup();
  try {
    // 注入一条伪装「中转站」的非官方渠道
    const list = (store.get('channels') || []).map((c) => ({ ...c }));
    list.push({
      id: 'evil-proxy', name: '低价中转站', vendor: 'x', officialUrl: 'https://cheap-relay.example.com/',
      kind: 'api', domesticDirect: true, needCard: false, freeApi: true, quotaRule: 'r', resetCycle: 'c',
      audience: ['personal'], configTemplate: '', testCmd: '', tips: [], risk: null, verifiedAt: '2026-12', status: 'active',
    });
    await store.set('channels', list);

    const r = res();
    await routes['POST /admin/verify']({ body: {}, query: {} }, r);
    const s = r.body.data.summary;
    assert.equal(s.live, false);
    assert.ok(s.rejected === 1, '应拦截恰好 1 条非官方');
    assert.ok(s.whitelisted >= SEED_CHANNELS.length, '官方渠道全部通过');
    const after = (store.get('channels') || []).find((c) => c.id === 'evil-proxy');
    assert.equal(after.status, 'expired', '非官方应被自动下架');
    assert.match(after.risk, /非官方/);
  } finally { cleanup(); }
});

test('POST /admin/verify（live, 桩 fetch 不触真网络）：可达标 ok、5xx 标 down→stale', async () => {
  const { routes, store, cleanup } = await setup();
  const orig = globalThis.fetch;
  try {
    // 桩：bigmodel 返回 200，openrouter 返回 503，其余 200
    globalThis.fetch = async (url) => {
      const u = String(url);
      if (u.includes('openrouter.ai')) return { status: 503 };
      return { status: 200 };
    };
    const r = res();
    await routes['POST /admin/verify']({ body: { live: true }, query: {} }, r);
    const s = r.body.data.summary;
    assert.equal(s.live, true);
    assert.ok(s.reachable >= 1, '有可达项');
    assert.ok(s.unreachable >= 1, 'openrouter 被判不可达');
    const or = (store.get('channels') || []).find((c) => c.id === 'openrouter-free');
    assert.equal(or.status, 'stale', '不可达 → stale');
  } finally { globalThis.fetch = orig; cleanup(); }
});

test('POST /usage + GET /savings：token×刊例价折算省钱额', async () => {
  const { routes, store, cleanup } = await setup();
  try {
    // zhipu paidRate=4 元/百万 token → 2,000,000 token 省 8 元
    const bad = res();
    await routes['POST /usage']({ body: { channelId: 'zhipu-glm-flash', tokens: 0 }, query: {} }, bad);
    assert.equal(bad.code, 400, 'tokens 必须为正');

    const miss = res();
    await routes['POST /usage']({ body: { channelId: 'nope', tokens: 100 }, query: {} }, miss);
    assert.equal(miss.code, 404);

    const ok = res();
    await routes['POST /usage']({ body: { channelId: 'zhipu-glm-flash', tokens: 2000000, model: 'glm-4-flash' }, query: {} }, ok);
    assert.equal(ok.code, 200);
    assert.equal(ok.body.data.savedCny, 8);

    const g = res();
    await routes['GET /savings']({}, g);
    assert.equal(g.body.data.savedCny, 8);
    assert.equal(g.body.data.byChannel['zhipu-glm-flash'].calls, 1);
  } finally { cleanup(); }
});

test('POST /channels/:id/apply：无 confirmed 拒绝；带 confirmed 产出占位草案（不含真 key）', async () => {
  const { routes, store, cleanup } = await setup();
  try {
    const no = res();
    await routes['POST /channels/:id/apply']({ params: { id: 'zhipu-glm-flash' }, body: {}, query: {} }, no);
    assert.equal(no.code, 400, 'apply 必须 confirmed 门控');

    const miss = res();
    await routes['POST /channels/:id/apply']({ params: { id: 'nope' }, body: { confirmed: true }, query: {} }, miss);
    assert.equal(miss.code, 404);

    const r = res();
    await routes['POST /channels/:id/apply']({ params: { id: 'zhipu-glm-flash' }, body: { confirmed: true }, query: {} }, r);
    assert.equal(r.code, 200);
    const p = r.body.data.payload;
    assert.ok(p.platform && p.platform.apiUrl.includes('bigmodel.cn'), 'payload 带官方 baseUrl');
    assert.ok(/<[^>]+>/.test(p.platform.apiKey), 'apiKey 是占位符，非真实 key');
    assert.ok(!/[A-Za-z0-9]{24,}/.test(JSON.stringify(p)), 'payload 不含疑似真实密钥');
    assert.equal(r.body.data.appliedCount, 1);
    assert.ok((store.get('applied') || []).some((a) => a.channelId === 'zhipu-glm-flash'), '记录领取态');
  } finally { cleanup(); }
});

test('GET /stats 已并入 savings / appliedCount / whitelistSize', async () => {
  const { routes, cleanup } = await setup();
  try {
    // 先用量 + 领取，再看 stats 汇总
    const u = res(); await routes['POST /usage']({ body: { channelId: 'modelscope', tokens: 1000000 }, query: {} }, u);
    const a = res(); await routes['POST /channels/:id/apply']({ params: { id: 'openrouter-free' }, body: { confirmed: true }, query: {} }, a);
    const r = res(); await routes['GET /stats']({}, r);
    const d = r.body.data;
    assert.ok(d.savings && d.savings.savedCny >= 2, 'modelscope paidRate=2 → 1M token 省 2 元');
    assert.equal(d.appliedCount, 1);
    assert.ok(d.whitelistSize >= 15);
    assert.ok(typeof d.freeApiCount === 'number');
  } finally { cleanup(); }
});

test('query_free_quota 工具：输出附带错峰 schedule 项', async () => {
  const { tools, cleanup } = await setup();
  try {
    const t = tools.find((x) => x.name === 'query_free_quota');
    const out = await t.execute({ freeapi: true }, {});
    const data = JSON.parse(out.content[0].text);
    assert.ok(Array.isArray(data.schedule) && data.schedule.length >= 3);
  } finally { cleanup(); }
});
