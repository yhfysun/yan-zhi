// AI 省钱中心目录页（P0 只读）。
// 数据来自插件后端 /api/plugin/free-ai-quota/*。API 基址取宿主注入或同源，与 desktop-manager 同口径。
const API_BASE = (window.electronAPI && window.electronAPI.apiBase) || (location.origin + '/api');
const PLUGIN = '/plugin/free-ai-quota';
const api = window.electronAPI || null;

// 复用应用登录态：auth_token 与本页同源时（安装版/Web 由 3001 提供）可直接读到，
// 用于把免费渠道写进核心 /api/platforms。跨源（dev 桌面主窗在 1420）读不到 → 降级为草案复制。
function authToken() {
  try { return localStorage.getItem('auth_token') || ''; } catch { return ''; }
}
function authHeaders(extra) {
  const h = { 'Content-Type': 'application/json', ...(extra || {}) };
  const t = authToken();
  if (t) h['Authorization'] = 'Bearer ' + t;
  return h;
}

// 权威端点来源：应用自己的厂商目录 /api/platforms/catalog（MODEL_PROVIDER_PRESETS）。
// 渠道带 providerKey 时，写入模型池用目录里的 baseUrl，插件里那份 BASE_URL 仅作离线/草案兜底，避免两处漂移。
let _catalog = null;
async function providerCatalog() {
  if (_catalog) return _catalog;
  try {
    const r = await fetch(API_BASE + '/platforms/catalog', { headers: authHeaders() });
    const j = await r.json().catch(() => ({}));
    const list = (j && j.data) || [];
    _catalog = {};
    for (const p of list) if (p && p.key) _catalog[p.key] = p;
  } catch { _catalog = {}; }
  return _catalog;
}
async function authoritativeBaseUrl(c) {
  if (!c || !c.providerKey) return '';
  const cat = await providerCatalog();
  const p = cat[c.providerKey];
  if (!p) return '';
  return (p.urlByProtocol && p.urlByProtocol.openai) || p.baseUrl || '';
}

const KIND_LABEL = { api: '免费API', app: '网页/本地', coding: '编程工具', compute: '算力券' };

const S = {
  stats: null,
  channels: [],
  filters: { domestic: false, nocard: false, freeapi: false },
  kind: '',
  audience: '',
  q: '',
};

const $ = (s, r = document) => r.querySelector(s);

async function request(path, opts) {
  const o = opts || {};
  const r = await fetch(API_BASE + PLUGIN + path, {
    ...o,
    headers: authHeaders(o.headers),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.error) throw new Error(j.error || ('HTTP ' + r.status));
  return j.data;
}

/* ---------------- 顶部省钱账 ---------------- */
function renderSavings() {
  const st = S.stats || {};
  const fmt = (n) => (n == null ? '—' : '¥' + Number(n).toLocaleString('zh-CN'));
  $('#sv-count').textContent = st.channelCount ?? '—';
  $('#sv-domestic').textContent = st.domesticDirectCount ?? '—';
  $('#sv-freeapi').textContent = st.freeApiCount ?? '—';
  $('#sv-personal').textContent = st.estimate ? fmt(st.estimate.personalMonthlyCny) : '—';
  $('#sv-saved').textContent = st.savings ? fmt(st.savings.savedCny) : '¥0';
  $('#sv-disc').textContent = st.disclaimer || '';
}

/* ---------------- 错峰监控 ---------------- */
async function renderSchedule() {
  const box = $('#schedule');
  let d;
  try {
    d = await request('/schedule');
  } catch (e) {
    box.classList.remove('show');
    return;
  }
  if (!d.items || !d.items.length) { box.classList.remove('show'); return; }
  const rows = d.items.map((it) =>
    '<div class="sched">' +
      '<div class="sn">' + escapeHtml(it.name) + '</div>' +
      '<div class="sm">' + escapeHtml(it.vendor) + '</div>' +
      (it.justRefreshed
        ? '<div class="sx">● 刚补满（' + it.resetHour + ':00）</div>'
        : '<div class="sx next">↻ ' + it.hoursToNext + 'h 后刷新（' + it.resetHour + ':00）</div>') +
    '</div>',
  ).join('');
  box.innerHTML = '<div class="hint">' + escapeHtml(d.hint) + '</div>' + rows;
  box.classList.add('show');
}

/* ---------------- 查询串 ---------------- */
function queryStr() {
  const p = new URLSearchParams();
  if (S.filters.domestic) p.set('domestic', '1');
  if (S.filters.nocard) p.set('nocard', '1');
  if (S.filters.freeapi) p.set('freeapi', '1');
  if (S.kind) p.set('kind', S.kind);
  if (S.audience) p.set('audience', S.audience);
  if (S.q) p.set('q', S.q);
  const s = p.toString();
  return s ? '?' + s : '';
}

async function loadChannels() {
  $('#grid').innerHTML = '<div class="loading">加载中…</div>';
  let d;
  try {
    d = await request('/channels' + queryStr());
  } catch (e) {
    $('#grid').innerHTML = '<div class="empty">加载失败：' + escapeHtml(e.message) + '</div>';
    return;
  }
  S.channels = d.channels || [];
  $('#count').textContent = S.channels.length + ' 个';
  renderCards();
}

function renderCards() {
  const grid = $('#grid');
  if (!S.channels.length) {
    grid.innerHTML = '<div class="empty">没有符合条件的渠道，试试放宽筛选。</div>';
    return;
  }
  grid.textContent = '';
  for (const c of S.channels) grid.appendChild(cardNode(c));
}

function badges(c) {
  const out = [];
  out.push('<span class="b kind">' + (KIND_LABEL[c.kind] || c.kind) + '</span>');
  if (c.domesticDirect) out.push('<span class="b ok">国内直连</span>');
  if (!c.needCard) out.push('<span class="b ok">免绑卡</span>');
  if (c.freeApi) out.push('<span class="b">免费 API</span>');
  if (c.risk) out.push('<span class="b warn">注意</span>');
  (c.audience || []).forEach((a) => {
    const m = { student: '学生', startup: '创业', personal: '个人' }[a];
    if (m) out.push('<span class="b">' + m + '</span>');
  });
  return out.join('');
}

function cardNode(c) {
  const el = document.createElement('div');
  el.className = 'card';
  el.innerHTML =
    '<div class="name"></div>' +
    '<div class="vendor"></div>' +
    '<div class="badges"></div>' +
    '<div class="rule"></div>' +
    '<div class="cycle"></div>' +
    '<div class="foot">' +
      '<button class="toggle" data-t>查看接入 ▾</button>' +
      '<a data-official>官网</a>' +
      '<span class="verified"></span>' +
    '</div>' +
    '<div class="detail" data-detail></div>';
  el.querySelector('.name').textContent = c.name;
  el.querySelector('.vendor').textContent = c.vendor;
  el.querySelector('.badges').innerHTML = badges(c);
  el.querySelector('.rule').textContent = c.quotaRule || '';
  el.querySelector('.cycle').textContent = c.resetCycle ? '↻ ' + c.resetCycle : '';
  const official = el.querySelector('[data-official]');
  official.href = c.officialUrl || '#';
  official.addEventListener('click', (e) => { e.preventDefault(); openUrl(c.officialUrl); });
  el.querySelector('.verified').textContent = c.verifiedAt ? '核验 ' + c.verifiedAt : '';
  el.querySelector('[data-t]').addEventListener('click', (e) => toggleDetail(e.currentTarget, c, el));
  return el;
}

/* ---------------- 详情（接入模板 + 避坑，含复制） ---------------- */
async function toggleDetail(btn, summary, card) {
  const box = card.querySelector('[data-detail]');
  if (box.classList.contains('open')) {
    box.classList.remove('open');
    btn.textContent = '查看接入 ▾';
    return;
  }
  btn.textContent = '收起 ▴';
  if (!box.dataset.loaded) {
    box.innerHTML = '<div class="loading" style="padding:14px 0">加载接入信息…</div>';
    box.classList.add('open');
    let full;
    try {
      const d = await request('/channels/' + encodeURIComponent(summary.id));
      full = d.channel;
    } catch (e) {
      box.innerHTML = '<div class="rule">加载失败：' + escapeHtml(e.message) + '</div>';
      return;
    }
    box.innerHTML = detailHtml(full);
    box.dataset.loaded = '1';
    bindCopy(box, full);
    bindApply(box, full);
  }
  box.classList.add('open');
}

function detailHtml(c) {
  const parts = [];
  if (c.risk) parts.push('<div class="rule"><span class="b risk">风险：' + escapeHtml(c.risk) + '</span></div>');
  if (c.configTemplate) {
    parts.push('<h5>接入配置（通用 OpenAI 兼容 / 按厂商）</h5>');
    parts.push('<div class="copyrow"><pre data-tpl></pre></div>');
    parts.push('<div class="copyrow"><button data-copy="tpl">复制配置</button><span class="verified">密钥请自行填官方占位符，切勿外传</span></div>');
  } else {
    parts.push('<h5>说明</h5><div class="rule">该渠道以网页/App 使用为主，无可程序化的通用接口模板。</div>');
  }
  if (c.testCmd) {
    parts.push('<h5>连通性测试</h5><div class="copyrow"><pre data-cmd></pre></div>');
    parts.push('<div class="copyrow"><button data-copy="cmd">复制命令</button></div>');
  }
  if (Array.isArray(c.tips) && c.tips.length) {
    parts.push('<h5 class="tips-title">避坑提醒</h5><ul>');
    c.tips.forEach((t) => parts.push('<li>' + escapeHtml(t) + '</li>'));
    parts.push('</ul>');
  }
  parts.push(
    '<h5>写入言智模型池（可选）</h5>' +
    '<div class="rule">在下方填入你领取到的<b>真实 API Key</b>，点「写入模型池」即以此免费渠道建一个 OpenAI 兼容平台，并<b>自动加入全局 LLM 候选池</b>（默认排到队尾做兜底，勾选「设为首选」则排到队首）。密钥与排位只经你的登录态提交到本机核心，插件不留存。不填 Key 仅复制草案手动录入。</div>' +
    '<div class="copyrow" style="margin-top:6px;flex-wrap:wrap;gap:6px">' +
      '<input class="keyin" data-key type="password" placeholder="粘贴你的免费额度 API Key（含占位符则不写库）" autocomplete="off" style="flex:1;min-width:220px">' +
      '<button class="apply" data-apply>写入模型池</button>' +
      '<label class="verified" style="display:inline-flex;align-items:center;gap:4px;cursor:pointer"><input type="checkbox" data-primary>设为首选</label>' +
      '<button data-copy-draft>复制接入草案</button>' +
      '<span class="verified" data-applied></span>' +
    '</div>',
  );
  return parts.join('');
}

async function bindApply(box, c) {
  const keyEl = box.querySelector('[data-key]');
  const badge = box.querySelector('[data-applied]');
  const btn = box.querySelector('[data-apply]');
  // 草案文本（无论写库成功与否都可复制手动录入）
  const draftText = [
    'name=' + (c.vendor + ' · ' + c.name),
    'apiUrl=' + (parseTemplate(c.configTemplate).baseUrl || ''),
    'modelId=' + (parseTemplate(c.configTemplate).model || ''),
    'apiKey=<你的免费额度Key>',
  ].join('\n');
  const draftBtn = box.querySelector('[data-copy-draft]');
  if (draftBtn) draftBtn.addEventListener('click', async () => {
    draftBtn.textContent = (await copyText(draftText)) ? '已复制 ✓' : '复制失败';
    setTimeout(() => { draftBtn.textContent = '复制接入草案'; }, 1400);
  });

  btn.addEventListener('click', async () => {
    const key = (keyEl.value || '').trim();
    const tpl = parseTemplate(c.configTemplate);
    const finalApiUrl = (await authoritativeBaseUrl(c)) || tpl.baseUrl || '';
    const realKey = key && !/^[<＜]|占位|placeholder|你的|YOUR/i.test(key) && key.length >= 8;
    if (!realKey) {
      badge.style.color = '#f0b96b';
      badge.textContent = '请先填入真实 Key（勿用占位符），否则只会复制草案，不写库。';
      await copyText(draftText);
      return;
    }
    if (!authToken()) {
      badge.style.color = '#f0b96b';
      badge.textContent = '未取到登录态（dev 桌面跨源）。已复制草案，请在「模型平台」手动录入或安装版/Web 内一键写入。';
      await copyText(draftText);
      return;
    }
    btn.disabled = true; const prev = btn.textContent; btn.textContent = '写入中…';
    const primary = !!(box.querySelector('[data-primary]') || {}).checked;
    let wrote = false; let why = ''; let created = null;
    try {
      const r = await fetch(API_BASE + '/platforms/custom-model', {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({
          apiFormat: 'openai',
          displayName: c.vendor + ' · ' + c.name,
          apiUrl: finalApiUrl,
          modelId: tpl.model || '',
          apiKey: key,
        }),
      });
      const j = await r.json().catch(() => ({}));
      if (r.ok && !j.error && j.data) { wrote = true; created = j.data; }
      else why = j.error || j.message || ('HTTP ' + r.status);
    } catch (e) { why = e.message; }
    btn.disabled = false; btn.textContent = prev;
    if (wrote) {
      badge.style.color = '#6ce39f';
      badge.textContent = '已建平台 ✓，正在排入模型池…';
      // 写入核心模型平台成功后，自动把该模型排入「全局 LLM 候选池」，使其立即可被智能体调用。
      let rk = { ok: false, why: '未取得平台/模型标识' };
      try {
        if (created && created.platformId && created.modelId) rk = await rankIntoPool(created.platformId, created.modelId, primary);
      } catch (e) { rk = { ok: false, why: e.message }; }
      if (rk.ok) {
        badge.textContent = (rk.already ? '已在模型池 ✓' : (primary ? '已写入模型池并设为首选 ✓' : '已写入模型池（排到队尾兜底）✓'))
          + ' 可在「模型池」继续调整';
      } else {
        badge.textContent = '已建平台 ✓，但自动排位未完成（' + escapeHtml(rk.why || '') + '），请在「模型池」手动添加';
      }
      try { await request('/channels/' + encodeURIComponent(c.id) + '/apply', { method: 'POST', body: JSON.stringify({ confirmed: true }) }); } catch { /* 记录领取态失败不阻断 */ }
    } else {
      badge.style.color = '#f0b96b';
      badge.textContent = '自动写入未完成（' + escapeHtml(why) + '）。';
      await copyText(draftText);
    }
  });
}

/** 宽松解析接入模板里的 BASE_URL / MODEL（写核心 custom-model 用） */
function parseTemplate(tpl) {
  const out = { baseUrl: '', model: '' };
  if (!tpl) return out;
  const grab = (re) => { const m = tpl.match(re); return m ? m[1].trim() : ''; };
  out.baseUrl = grab(/BASE_URL\s*=\s*(\S+)/i);
  out.model = grab(/(?:^|\s)MODEL\s*=\s*(\S+)/i);
  return out;
}

/**
 * 把刚建的免费模型排入「全局 LLM 候选池」（写核心 /api/model-pools，带登录态）。
 * 池条目用 model 行的 uuid（见 services/model-pools.ts mapPoolIds 按 m.id 解析），
 * 而 custom-model 只回 modelId 字符串 → 先 GET /platforms/:pid/models 查回 uuid。
 * @param primary true=置队首（首选），false=置队尾（兜底，不抢现有首选）
 */
async function rankIntoPool(platformId, modelApiId, primary) {
  const H = authHeaders();
  // 1) 查回新建模型行的 uuid
  const mr = await fetch(API_BASE + '/platforms/' + encodeURIComponent(platformId) + '/models', { headers: H });
  const mj = await mr.json().catch(() => ({}));
  const rows = (mj && mj.data) || [];
  const row = rows.find((r) => r.modelId === modelApiId || r.model_id === modelApiId) || rows[0];
  if (!row || !row.id) return { ok: false, why: '未找到新建模型行' };
  const mid = row.id;
  // 2) 读当前全局池
  const gr = await fetch(API_BASE + '/model-pools', { headers: H });
  const gj = await gr.json().catch(() => ({}));
  const g = (gj && gj.data && gj.data.global) || {};
  const llm = Array.isArray(g.llm) ? g.llm.slice() : [];
  if (llm.includes(mid)) return { ok: true, already: true };
  const next = primary ? [mid].concat(llm) : llm.concat([mid]);
  // 3) 写回（保留其余槽位与路由策略）
  const body = {
    llm: next,
    vision: Array.isArray(g.vision) ? g.vision : [],
    image: Array.isArray(g.image) ? g.image : [],
    video: Array.isArray(g.video) ? g.video : [],
    routing: g.routing || 'priority',
  };
  const pr = await fetch(API_BASE + '/model-pools/global', { method: 'PUT', headers: H, body: JSON.stringify(body) });
  const pj = await pr.json().catch(() => ({}));
  if (pr.ok && !pj.error) return { ok: true };
  return { ok: false, why: pj.error || ('HTTP ' + pr.status) };
}

function bindCopy(box, c) {
  const tpl = box.querySelector('[data-tpl]');
  if (tpl) tpl.textContent = c.configTemplate || '';
  const cmd = box.querySelector('[data-cmd]');
  if (cmd) cmd.textContent = c.testCmd || '';
  box.querySelectorAll('[data-copy]').forEach((b) => {
    b.addEventListener('click', async () => {
      const key = b.getAttribute('data-copy');
      const text = key === 'cmd' ? c.testCmd : c.configTemplate;
      const done = await copyText(text || '');
      b.textContent = done ? '已复制 ✓' : '复制失败';
      setTimeout(() => { b.textContent = key === 'cmd' ? '复制命令' : '复制配置'; }, 1400);
    });
  });
}

/* ---------------- 工具 ---------------- */
async function copyText(t) {
  try {
    if (navigator.clipboard && window.isSecureContext) { await navigator.clipboard.writeText(t); return true; }
  } catch { /* 回落 */ }
  try {
    const ta = document.createElement('textarea');
    ta.value = t; ta.style.position = 'fixed'; ta.style.opacity = '0';
    document.body.appendChild(ta); ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch { return false; }
}

function openUrl(u) {
  if (!u) return;
  if (api && api.shell && typeof api.shell.openExternal === 'function') { api.shell.openExternal(u).catch(() => window.open(u, '_blank')); }
  else window.open(u, '_blank', 'noopener');
}

function escapeHtml(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/* ---------------- 自定义下拉（替代原生 select，统一暗色样式） ---------------- */
function closeAllDropdowns() {
  document.querySelectorAll('.sel').forEach((r) => {
    const m = r.querySelector('.sel-menu');
    const b = r.querySelector('.sel-btn');
    if (m) m.classList.remove('open');
    if (b) b.setAttribute('aria-expanded', 'false');
  });
}

function initDropdown(root) {
  const btn = root.querySelector('.sel-btn');
  const label = root.querySelector('.sel-label');
  const menu = root.querySelector('.sel-menu');
  if (!btn || !menu) return;
  const opts = Array.from(menu.querySelectorAll('.sel-opt'));
  const sync = (v) => {
    root.value = v;
    const sel = opts.find((o) => o.dataset.value === v) || opts[0];
    if (sel) {
      label.textContent = sel.textContent;
      opts.forEach((o) => {
        o.classList.toggle('on', o === sel);
        o.setAttribute('aria-selected', o === sel ? 'true' : 'false');
      });
    }
    btn.setAttribute('aria-expanded', 'false');
    menu.classList.remove('open');
  };
  sync(root.dataset.value != null ? root.dataset.value : (opts[0] && opts[0].dataset.value) || '');
  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    const willOpen = !menu.classList.contains('open');
    closeAllDropdowns();
    if (willOpen) { menu.classList.add('open'); btn.setAttribute('aria-expanded', 'true'); }
  });
  opts.forEach((o) => o.addEventListener('click', (e) => {
    e.stopPropagation();
    const v = o.dataset.value;
    const changed = v !== root.value;
    sync(v);
    if (changed) root.dispatchEvent(new Event('change', { bubbles: true }));
  }));
}

function initDropdowns() {
  document.querySelectorAll('.sel').forEach(initDropdown);
  document.addEventListener('click', closeAllDropdowns);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeAllDropdowns(); });
}

/* ---------------- 交互绑定 ---------------- */
function bindFilters() {
  document.querySelectorAll('.chip[data-f]').forEach((chip) => {
    chip.addEventListener('click', () => {
      const k = chip.getAttribute('data-f');
      S.filters[k] = !S.filters[k];
      chip.classList.toggle('on', S.filters[k]);
      loadChannels();
    });
  });
  $('#kindSel').addEventListener('change', (e) => { S.kind = e.target.value; loadChannels(); });
  $('#audSel').addEventListener('change', (e) => { S.audience = e.target.value; loadChannels(); });
  let timer = null;
  $('#q').addEventListener('input', (e) => {
    clearTimeout(timer);
    timer = setTimeout(() => { S.q = e.target.value.trim(); loadChannels(); }, 200);
  });
  $('#btnRefresh').addEventListener('click', boot);
  $('#btnVerify').addEventListener('click', onVerify);
  $('#btnClose').addEventListener('click', () => {
    if (api && api.pluginWindow && api.pluginWindow.close) {
      api.pluginWindow.close().catch(() => window.close());
    } else window.close();
  });
}

async function onVerify() {
  const b = $('#btnVerify');
  const prev = b.textContent;
  b.textContent = '核验中…'; b.disabled = true;
  try {
    const d = await request('/admin/verify', { method: 'POST', body: JSON.stringify({}) });
    const s = d.summary || {};
    b.textContent = '拦截 ' + (s.rejected || 0) + ' · 通过 ' + (s.whitelisted || 0);
    await loadChannels();
  } catch (e) {
    b.textContent = prev;
    $('#sv-disc').textContent = '核验失败：' + e.message;
  } finally {
    b.disabled = false;
    setTimeout(() => { b.textContent = '核验渠道'; }, 2200);
  }
}

async function boot() {
  try {
    S.stats = await request('/stats');
    renderSavings();
  } catch (e) {
    $('#sv-disc').textContent = '省钱账加载失败：' + e.message;
  }
  await renderSchedule();
  await loadChannels();
}

initDropdowns();
bindFilters();
boot();
