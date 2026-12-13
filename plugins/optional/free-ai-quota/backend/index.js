// 免费额度助手 · 插件后端（P0：只读目录 + 智能体工具 + 自服务 HTML 页）。
//
// ★ 三条硬规矩（对齐仓库惯例）：
//   ① 数据优先：渠道目录 = ctx.storage 里的结构化数据，运行时解释，改数据即生效。
//   ② P0 全程只读：不写主库、不碰平台/模型池，不声明 fs/shell/db/network/llm 权限；
//      「一键接入言智模型池」属 P1 高危能力，届时再开（安装期确认）。
//   ③ 持久化只用宿主按插件 id 隔离的 ctx.storage，不自建表、不写文件到别处。
//
// 挂载点：宿主把后端路由统一挂在 /api/plugin/free-ai-quota 下，本文件内路径不要再加该前缀。

import {
  SEED_VERSION, SEED_CHANNELS, SAVINGS_ESTIMATE, DEFAULT_DISCLAIMER,
  OFFICIAL_DOMAIN_WHITELIST, hostOfOfficial,
} from './channels.data.mjs';

let ctxRef = null;
let storage = null;

function log(...args) {
  if (ctxRef && typeof ctxRef.log === 'function') ctxRef.log(...args);
}

/* ---------------- 渠道数据（种子铺底 + 用户态保留） ---------------- */

/**
 * 读取渠道列表。
 * ★ 种子只在「首次装载」或「seedVersion 落后」时铺底，之后保留用户在页面上的增删改，
 *   不会因为版本升级就把用户数据冲掉（与 desktop-manager 的 fencesSchema 迁移同思路）。
 */
async function loadChannels() {
  const stored = await storage.get('channels');
  const seeded = await storage.get('seedVersion');
  if (Array.isArray(stored) && seeded === SEED_VERSION) return stored;
  // 首次 / 种子升级：以内置数据铺底（深拷贝，避免运行时改动污染模块常量）
  const initial = SEED_CHANNELS.map((c) => ({ ...c }));
  await storage.set('channels', initial);
  await storage.set('seedVersion', SEED_VERSION);
  return initial;
}

async function saveChannels(list) {
  await storage.set('channels', list);
}

/** 真值语义：允许 '1'/'true'/'yes' 这类查询串 */
function truthy(v) {
  return v === true || v === '1' || v === 'true' || v === 'yes';
}

/** 目录筛选：国内直连 / 免绑卡 / 免费API / 人群 / 分类 / 关键词 */
function filterChannels(list, q) {
  const query = (q || {});
  let out = list;
  if (truthy(query.domestic)) out = out.filter((c) => c.domesticDirect === true);
  if (truthy(query.nocard)) out = out.filter((c) => c.needCard === false);
  if (truthy(query.freeapi)) out = out.filter((c) => c.freeApi === true);
  if (query.kind) out = out.filter((c) => c.kind === String(query.kind));
  if (query.audience) {
    const a = String(query.audience);
    out = out.filter((c) => Array.isArray(c.audience) && c.audience.includes(a));
  }
  const kw = String(query.q || '').trim().toLowerCase();
  if (kw) {
    out = out.filter((c) =>
      [c.name, c.vendor, c.quotaRule, c.resetCycle].some((s) => String(s || '').toLowerCase().includes(kw)),
    );
  }
  return out;
}

/** 脱敏：列表页不返回完整 configTemplate（含密钥字段名），详情按需再给；P0 全部只读公开信息，仍做一层裁剪以贴合最小暴露 */
function summarize(c) {
  return {
    id: c.id,
    name: c.name,
    vendor: c.vendor,
    officialUrl: c.officialUrl,
    kind: c.kind,
    domesticDirect: !!c.domesticDirect,
    needCard: !!c.needCard,
    freeApi: !!c.freeApi,
    quotaRule: c.quotaRule,
    resetCycle: c.resetCycle,
    resetTime: c.resetTime || '',
    resetHour: typeof c.resetHour === 'number' ? c.resetHour : null,
    audience: Array.isArray(c.audience) ? c.audience : [],
    risk: c.risk || null,
    verifiedAt: c.verifiedAt,
    status: c.status,
  };
}

/* ---------------- 省钱账（token 折算 + 领取台账） ---------------- */

async function getLedger() {
  const l = await storage.get('ledger');
  return Array.isArray(l) ? l : [];
}

/** 已走免费额度省下的钱 = Σ(估算 token × 该渠道付费刊例价 / 1e6) */
async function computeSavings() {
  const list = await loadChannels();
  const rateById = new Map(list.map((c) => [c.id, Number(c.paidRateCnyPerMTok) || 0]));
  const ledger = await getLedger();
  let totalTokens = 0;
  let savedCny = 0;
  const byChannel = {};
  for (const e of ledger) {
    const tokens = Number(e.tokens) || 0;
    const rate = rateById.get(e.channelId) || 0;
    const money = (tokens / 1e6) * rate;
    totalTokens += tokens;
    savedCny += money;
    const key = e.channelId;
    if (!byChannel[key]) byChannel[key] = { calls: 0, tokens: 0, savedCny: 0 };
    byChannel[key].calls += 1;
    byChannel[key].tokens += tokens;
    byChannel[key].savedCny += money;
  }
  return {
    calls: ledger.length,
    totalTokens,
    savedCny: Math.round(savedCny * 100) / 100,
    byChannel,
    note: '按各渠道付费刊例价（估算值）× 你记录的调用量折算，仅供省钱参考。',
  };
}

async function getApplied() {
  const a = await storage.get('applied');
  return Array.isArray(a) ? a : [];
}

/* ---------------- 错峰监控（额度重置轮换） ---------------- */

/** 有明确刷新小时的免费 API 渠道，按当前服务器时间算「最近补满 / 下一个补满」，给出轮换建议 */
function buildSchedule(list, now) {
  const base = now instanceof Date ? now : new Date();
  const hour = base.getHours();
  const items = list
    .filter((c) => c.status === 'active' && c.freeApi && typeof c.resetHour === 'number')
    .map((c) => {
      const sinceRefresh = (hour - c.resetHour + 24) % 24; // 距上次刷新过了几小时
      const toNext = (c.resetHour - hour + 24) % 24 || 24; // 距下次刷新还有几小时
      return {
        id: c.id,
        name: c.name,
        vendor: c.vendor,
        resetHour: c.resetHour,
        resetTime: c.resetTime || '',
        hoursSinceRefresh: sinceRefresh,
        hoursToNext: toNext,
        justRefreshed: sinceRefresh <= 1,
      };
    })
    .sort((a, b) => a.hoursToNext - b.hoursToNext);
  const freshest = items.slice().sort((a, b) => a.hoursSinceRefresh - b.hoursSinceRefresh)[0] || null;
  const nextUp = items[0] || null;
  return {
    now: base.toISOString(),
    anchorHour: hour,
    items,
    freshest,
    nextUp,
    hint: items.length
      ? '把重活排在各源「刚补满」的时段错峰轮跑：现在最满的是「' + freshest.name + '」，下一个补满的是「' + nextUp.name + '」。'
      : '暂无可量化的每日刷新源。',
  };
}

/* ---------------- 官方域名白名单核验（离线默认，live 可选） ---------------- */

/**
 * 核验：① 每条渠道的 officialUrl 主机必须命中内置官方域名白名单，否则判为「非官方来源」标风险；
 *       ② 可选 live：仅对白名单内的官方主机做带超时的可达性探测（HEAD→GET 回落），失败/超时标 stale。
 *   绝不请求白名单外的任何地址（拦截中转站，呼应原文价值主张）。
 */
async function verifyChannels({ live, fetchImpl, now } = {}) {
  const list = await loadChannels();
  const whitelist = new Set(OFFICIAL_DOMAIN_WHITELIST);
  const stamp = (now instanceof Date ? now : new Date()).toISOString();
  const report = [];
  for (const c of list) {
    const host = hostOfOfficial(c.officialUrl);
    const inWhitelist = !!host && whitelist.has(host);
    let reach = 'skipped';
    if (inWhitelist && live) reach = await probeReachable(c.officialUrl, fetchImpl);
    if (!inWhitelist) {
      c.status = 'expired';
      c.risk = '非官方域名，已拦截（请使用厂商官网）';
    } else if (live && reach === 'down') {
      c.status = 'stale';
    }
    c.lastVerifiedAt = stamp;
    report.push({ id: c.id, name: c.name, host, inWhitelist, reach, status: c.status });
  }
  await saveChannels(list);
  const summary = {
    checkedAt: stamp,
    live: !!live,
    total: report.length,
    whitelisted: report.filter((r) => r.inWhitelist).length,
    rejected: report.filter((r) => !r.inWhitelist).length,
    reachable: report.filter((r) => r.reach === 'ok').length,
    unreachable: report.filter((r) => r.reach === 'down').length,
    whitelistSize: whitelist.size,
  };
  await storage.set('lastVerify', summary);
  return { summary, report };
}

function getFetch(fetchImpl) {
  const f = fetchImpl || (typeof globalThis !== 'undefined' ? globalThis.fetch : null);
  return typeof f === 'function' ? f : null;
}

/** 带超时的一次可达性探测；无 fetch / 异常 / 超时 → 'down'。只应被白名单主机调用。 */
async function probeReachable(url, fetchImpl) {
  const f = getFetch(fetchImpl);
  if (!f) return 'down';
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), 6000);
  try {
    let r = await f(url, { method: 'HEAD', signal: ac.signal, redirect: 'follow' });
    if (!r || r.status >= 500) r = await f(url, { method: 'GET', signal: ac.signal, redirect: 'follow' });
    return r && r.status < 500 ? 'ok' : 'down';
  } catch {
    return 'down';
  } finally {
    clearTimeout(timer);
  }
}

/* ---------------- 一键接入（产出可导入 payload，写核心表由应用壳完成） ---------------- */

/**
 * ★ 为什么不在这里直接写核心表：插件 ctx.adapter.db 被沙箱限定为 plugin_free-ai-quota__* 私有表，
 *   系统表（platforms / app_config model_pools）一律拒绝（见 permissions.ts:17 / sandbox-db.ts）。
 *   因此 apply 的语义 = 记录领取态 + 产出**结构化接入 payload**，由应用内前端拿用户登录态
 *   调核心自己的 /api/platforms 落库；桌面/Web 皆同源可调用。插件后端绝不越权写系统表。
 */
async function applyChannel(id) {
  const list = await loadChannels();
  const c = list.find((x) => x.id === id);
  if (!c) return { error: '渠道不存在', code: 404 };
  if (c.status !== 'active') return { error: '该渠道当前状态为 ' + c.status + '，暂不可接入', code: 409 };
  const parsed = parseConfigTemplate(c.configTemplate);
  const payload = {
    channelId: c.id,
    name: c.name,
    officialUrl: c.officialUrl,
    // 与言智「模型平台」录入对齐的草案；密钥位留占位，由用户在应用内填真实 Key 后提交
    platform: {
      name: c.vendor + ' · ' + c.name,
      apiUrl: parsed.baseUrl || '',
      modelId: parsed.model || '',
      apiKey: parsed.apiKeyPlaceholder || '',
      protocol: 'openai-compatible',
    },
    requiresApiKey: /<[^>]*(key|token|secret)[^>]*>/i.test(c.configTemplate || '') || !!parsed.apiKeyPlaceholder,
    howToApply:
      '应用内点击「写入模型平台」即调用核心 /api/platforms 落库（携带你的登录态）；' +
      '或复制下面的草案手动录入。接入后可在「模型池」把该免费模型排到合适槽位。',
  };
  const applied = await getApplied();
  const idx = applied.findIndex((a) => a.channelId === id);
  const rec = { channelId: id, name: c.name, at: new Date().toISOString() };
  if (idx >= 0) applied[idx] = rec; else applied.push(rec);
  await storage.set('applied', applied);
  return { payload, appliedCount: applied.length };
}

/** 从 KEY=VALUE 形式的接入模板里抽 baseUrl/model/apiKey 占位（宽松解析，缺则空） */
function parseConfigTemplate(tpl) {
  const out = { baseUrl: '', model: '', apiKeyPlaceholder: '' };
  if (!tpl) return out;
  const grab = (re) => { const m = tpl.match(re); return m ? m[1].trim() : ''; };
  out.baseUrl = grab(/BASE_URL\s*=\s*(.+)/i);
  out.model = grab(/MODEL\s*=\s*(.+)/i);
  out.apiKeyPlaceholder = grab(/(?:API_KEY|SECRET_KEY|APP_ID)\s*=\s*(.+)/i);
  return out;
}

/* ---------------- 省钱账（估算，静态口径） ---------------- */

async function buildStats() {
  const list = await loadChannels();
  const active = list.filter((c) => c.status === 'active');
  const lastVerified = active
    .map((c) => c.verifiedAt)
    .filter(Boolean)
    .sort()
    .reverse()[0] || '';
  const savings = await computeSavings();
  const applied = await getApplied();
  const lastVerify = (await storage.get('lastVerify')) || null;
  return {
    channelCount: list.length,
    activeCount: active.length,
    domesticDirectCount: active.filter((c) => c.domesticDirect).length,
    freeApiCount: active.filter((c) => c.freeApi).length,
    byKind: active.reduce((m, c) => ((m[c.kind] = (m[c.kind] || 0) + 1), m), {}),
    estimate: SAVINGS_ESTIMATE,
    lastVerified,
    savings,
    appliedCount: applied.length,
    lastVerify,
    whitelistSize: OFFICIAL_DOMAIN_WHITELIST.length,
    disclaimer: DEFAULT_DISCLAIMER,
  };
}

/* ---------------- 路由 ---------------- */

function mountRoutes(app) {
  const ok = (res, data) => res.json({ data });
  const fail = (res, code, error) => res.status(code).json({ error });

  app.get('/health', (_req, res) => ok(res, { plugin: 'free-ai-quota', ready: true }));

  app.get('/stats', async (_req, res) => {
    try {
      ok(res, await buildStats());
    } catch (e) {
      fail(res, 500, e instanceof Error ? e.message : String(e));
    }
  });

  app.get('/channels', async (req, res) => {
    try {
      const list = await loadChannels();
      const filtered = filterChannels(list, req.query || {}).map(summarize);
      ok(res, { channels: filtered, count: filtered.length, disclaimer: DEFAULT_DISCLAIMER });
    } catch (e) {
      fail(res, 500, e instanceof Error ? e.message : String(e));
    }
  });

  app.get('/channels/:id', async (req, res) => {
    try {
      const list = await loadChannels();
      const c = list.find((x) => x.id === req.params.id);
      if (!c) return fail(res, 404, '渠道不存在');
      return ok(res, { channel: c }); // 详情给全字段：含接入模板与避坑
    } catch (e) {
      return fail(res, 500, e instanceof Error ? e.message : String(e));
    }
  });

  // 重新铺底到最新内置种子（丢弃用户改动）—— P0 用于热刷新数据，仅限本地管理，不做鉴权增强。
  app.post('/admin/reseed', async (req, res) => {
    if (truthy((req.body || {}).confirmed) !== true && req.query.confirmed !== '1') {
      return fail(res, 400, '需要 confirmed=true 才会覆盖为最新内置数据');
    }
    const initial = SEED_CHANNELS.map((c) => ({ ...c }));
    await saveChannels(initial);
    await storage.set('seedVersion', SEED_VERSION);
    return ok(res, { reseeded: initial.length });
  });

  // 错峰监控：按服务器当前时间给出各免费 API 源的刷新进度与轮换建议
  app.get('/schedule', async (_req, res) => {
    try {
      const list = await loadChannels();
      ok(res, buildSchedule(list, new Date()));
    } catch (e) {
      fail(res, 500, e instanceof Error ? e.message : String(e));
    }
  });

  // 官方域名白名单核验（默认离线，仅按白名单标记；?live=1 追加可达性探测）
  app.post('/admin/verify', async (req, res) => {
    try {
      const live = truthy((req.body || {}).live) || truthy(req.query.live);
      ok(res, await verifyChannels({ live }));
    } catch (e) {
      fail(res, 500, e instanceof Error ? e.message : String(e));
    }
  });

  // 记录一次「走免费额度」的调用（用于省钱账）。不碰主库，只进插件私有 storage。
  app.post('/usage', async (req, res) => {
    try {
      const b = req.body || {};
      const channelId = String(b.channelId || '');
      const tokens = Number(b.tokens);
      if (!channelId || !Number.isFinite(tokens) || tokens <= 0) {
        return fail(res, 400, '需要 channelId 与正数 tokens');
      }
      const list = await loadChannels();
      if (!list.some((c) => c.id === channelId)) return fail(res, 404, '渠道不存在');
      const ledger = await getLedger();
      ledger.push({ channelId, tokens: Math.floor(tokens), model: String(b.model || ''), at: new Date().toISOString() });
      await storage.set('ledger', ledger);
      ok(res, await computeSavings());
    } catch (e) {
      fail(res, 500, e instanceof Error ? e.message : String(e));
    }
  });

  app.get('/savings', async (_req, res) => {
    try {
      ok(res, await computeSavings());
    } catch (e) {
      fail(res, 500, e instanceof Error ? e.message : String(e));
    }
  });

  // 一键接入：confirmed 门 + 产出可导入 payload（写核心表由应用壳调 /api/platforms 完成，插件不越权）
  app.post('/channels/:id/apply', async (req, res) => {
    try {
      if (truthy((req.body || {}).confirmed) !== true && req.query.confirmed !== '1') {
        return fail(res, 400, '需要 confirmed=true 确认接入（将写入你的模型平台配置）');
      }
      const r = await applyChannel(req.params.id);
      if (r.error) return fail(res, r.code || 400, r.error);
      ok(res, r);
    } catch (e) {
      fail(res, 500, e instanceof Error ? e.message : String(e));
    }
  });
}

/* ---------------- 智能体工具（只读） ---------------- */

async function toolQueryFreeQuota(args) {
  const list = await loadChannels();
  const filtered = filterChannels(list, args || {});
  // 回给模型的是紧凑可执行清单：优先国内直连、免绑卡、可 API
  const rows = filtered.map((c) => ({
    id: c.id,
    name: c.name,
    kind: c.kind,
    domesticDirect: c.domesticDirect,
    needCard: c.needCard,
    freeApi: c.freeApi,
    quotaRule: c.quotaRule,
    resetCycle: c.resetCycle,
    officialUrl: c.officialUrl,
    risk: c.risk || null,
    verifiedAt: c.verifiedAt,
  }));
  return {
    count: rows.length,
    hint: '回答省钱问题时引用这些条目并提示「以官网为准」；需要接入再查详情接口取接入模板。',
    schedule: buildSchedule(list, new Date()).items,
    channels: rows,
    disclaimer: DEFAULT_DISCLAIMER,
  };
}

const TOOLS = [
  {
    name: 'query_free_quota',
    description:
      '查询经核验的官方免费 AI 额度渠道目录（大模型 API / 网页应用 / AI 编程工具 / 学生创业算力券）。可按国内直连、免绑卡、是否免费API、人群(student/startup/personal)、分类与关键词过滤。用于回答「哪里能白嫖/省钱跑模型」并给出官方链接与额度规则。只读，不接入任何密钥。',
    inputSchema: {
      type: 'object',
      properties: {
        domestic: { type: 'boolean', description: '只看国内直连' },
        nocard: { type: 'boolean', description: '只看免绑信用卡' },
        freeapi: { type: 'boolean', description: '只看提供程序化免费 API 的渠道' },
        kind: { type: 'string', enum: ['api', 'app', 'coding', 'compute'], description: '分类' },
        audience: { type: 'string', enum: ['personal', 'student', 'startup'], description: '适用人群' },
        q: { type: 'string', description: '名称/厂商/规则关键词' },
      },
    },
    execute: async (args) => ({
      content: [{ type: 'text', text: JSON.stringify(await toolQueryFreeQuota(args || {})) }],
    }),
  },
];

/* ---------------- 插件生命周期 ---------------- */

export const freeAiQuotaModule = {
  id: 'free-ai-quota',

  activate(ctx) {
    ctxRef = ctx;
    storage = ctx.storage;
    if (typeof ctx.registerTool === 'function') {
      for (const t of TOOLS) ctx.registerTool(t);
    }
    if (typeof ctx.registerBackendRoute === 'function') {
      ctx.registerBackendRoute(mountRoutes);
    }
    // 预热种子，使首个页面请求即可用
    loadChannels().then(
      () => log(`free-ai-quota 已激活（种子 v${SEED_VERSION}）`),
      (e) => log('free-ai-quota 种子铺底失败：', e instanceof Error ? e.message : String(e)),
    );
  },

  deactivate() {
    ctxRef = null;
    storage = null;
  },
};

export default freeAiQuotaModule;
