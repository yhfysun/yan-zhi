// 随手记 · 面板
//
// ★ 这里**没有任何模型调用**：所有数据都来自本地后端 /api/plugin/personal-ledger/*
//   （它只用 ctx.storage，不联网）。断网 = 照常工作，这正是插件的立身之本。
// 图表由 ./charts.js 自绘 SVG，插件零外部依赖、零 CDN。
import { donut, dailyBars, monthlyTrend, hbars, budgetBars, spark } from './charts.js';

const api = window.electronAPI || null;
const API_BASE = (api && api.apiBase) || (location.origin + '/api');
const PLUGIN = '/plugin/personal-ledger';
const $ = (id) => document.getElementById(id);

// iframe 内嵌时，宿主可在 URL 里带 ?token=xxx，此处提取并在所有 API 调用中转发
const AUTH_TOKEN = (() => {
  try { return new URLSearchParams(location.search).get('token') || ''; } catch { return ''; }
})();

let state = null;          // /state 快照
let month = '';            // YYYY-MM
let typeFilter = '';
let editing = null;        // 正在编辑的记录
let pending = null;        // 快速记账的待确认表单

async function request(path, opts) {
  const url = API_BASE + PLUGIN + path + (AUTH_TOKEN ? (path.includes('?') ? '&' : '?') + 'token=' + encodeURIComponent(AUTH_TOKEN) : '');
  const r = await fetch(url, Object.assign({
    headers: { 'Content-Type': 'application/json' },
  }, opts || {}));
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.error) throw new Error(j.error || ('HTTP ' + r.status));
  return j.data;
}
const post = (p, body) => request(p, { method: 'POST', body: JSON.stringify(body || {}) });
const put = (p, body) => request(p, { method: 'PUT', body: JSON.stringify(body || {}) });
const patch = (p, body) => request(p, { method: 'PATCH', body: JSON.stringify(body || {}) });
const del = (p) => request(p, { method: 'DELETE' });

function toast(msg, isErr) {
  const el = $('toast');
  el.textContent = msg;
  el.style.background = isErr ? '#2a1720' : '#1b2230';
  el.style.borderColor = isErr ? 'rgba(255,90,90,.35)' : 'rgba(255,255,255,.14)';
  el.classList.add('show');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => el.classList.remove('show'), isErr ? 3600 : 2000);
}

const yuan = (cents) => ((Number(cents) || 0) / 100).toFixed(2);
const TYPE_CN = { expense: '支出', income: '收入', transfer: '转账' };
const dayToTs = (v) => {
  if (!v) return Date.now();
  const m = String(v).match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return Date.now();
  const now = new Date();
  return new Date(+m[1], +m[2] - 1, +m[3], now.getHours(), now.getMinutes()).getTime();
};
const tsToDay = (ts) => {
  const d = new Date(ts);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const shiftMonth = (m, delta) => {
  const [y, mo] = m.split('-').map(Number);
  const d = new Date(y, mo - 1 + delta, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
};
const monthLabel = (m) => {
  const [y, mo] = String(m).split('-');
  return `${y}年${Number(mo)}月`;
};

/* ---------------- 加载 ---------------- */

async function load(keepList) {
  try {
    state = await request('/state?month=' + encodeURIComponent(month));
    renderAll();
    if (!keepList) await loadList();
  } catch (e) {
    toast('加载失败：' + e.message, true);
  }
}

function renderAll() {
  const r = state.report;
  const m = monthLabel(month);
  const withUnit = (txt) => `<span>${txt}</span><span class="u">元</span>`;
  $('mLabel').textContent = m;
  $('kExp').innerHTML = withUnit(yuan(r.summary.expense));
  $('kExp').className = 'v exp';
  $('kInc').innerHTML = withUnit(yuan(r.summary.income));
  $('kInc').className = 'v inc';
  $('kNet').innerHTML = withUnit(yuan(r.summary.net));
  $('kNet').className = 'v ' + (r.summary.net < 0 ? 'neg' : 'inc');
  $('kCnt').textContent = r.summary.count;

  const prev = (r.monthly || [])[r.monthly.length - 2];
  $('kNetHint').textContent = r.summary.net >= 0 ? '本月结余' : '本月入不敷出';
  $('kCntHint').textContent = prev ? `上月支出 ${yuan(prev.expense)}` : '尚无对比';
  dailyBars($('chDaily'), r.daily && r.daily.days);
  donut($('chCat'), r.expenseByCategory, { centerLabel: '支出', empty: '本月还没有支出记录' });
  $('catTotal').textContent = r.expenseByCategory.length ? `Top ${Math.min(8, r.expenseByCategory.length)}` : '';
  monthlyTrend($('chMonthly'), r.monthly);
  hbars($('chBal'), r.balances, { max: 8 });
  budgetBars($('chBudget'), r.budgets);
  spark($('kExpSpark'), (r.monthly || []).map((x) => x.expense), { color: '#ffa86b' });
  spark($('kIncSpark'), (r.monthly || []).map((x) => x.income), { color: '#6ee7a8' });

  fillSelects();
}

function fillSelects() {
  const cats = state.categories || [];
  const accts = state.usedAccounts || (state.accounts || []).map((a) => a.name);
  const opt = (list, sel, all) => {
    const cur = sel.value;
    sel.innerHTML = (all ? `<option value="">${all}</option>` : '')
      + list.map((x) => `<option value="${escAttr(x)}">${escAttr(x)}</option>`).join('');
    if (list.includes(cur) || cur === '') sel.value = cur;
  };
  opt(cats.map((c) => c.name), $('fCategory'), '全部分类');
  opt(accts, $('fAccount'), '全部账户');
  opt(cats.map((c) => c.name), $('pCategory'), '');
  opt(cats.map((c) => c.name), $('eCategory'), '');
  opt(accts, $('pAccount'), '');
  opt(accts, $('eAccount'), '');
  opt(accts, $('pToAccount'), '');
  opt(accts, $('eToAccount'), '');
}
const escAttr = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

/* ---------------- 明细 ---------------- */

async function loadList() {
  const q = new URLSearchParams({ month });
  if (typeFilter) q.set('type', typeFilter);
  const cat = $('fCategory').value; if (cat) q.set('category', cat);
  const acc = $('fAccount').value; if (acc) q.set('account', acc);
  const kw = $('fQ').value.trim(); if (kw) q.set('q', kw);
  let data;
  try { data = await request('/records?' + q); } catch (e) { return toast(e.message, true); }
  const rows = data.records || [];
  const colorOf = (name) => (state.categories.find((c) => c.name === name) || {}).color || '#64748b';
  let html = '';
  let lastDay = '';
  for (const rec of rows) {
    if (rec.day !== lastDay) {
      lastDay = rec.day;
      const daySum = rows.filter((x) => x.day === lastDay && x.type === 'expense').reduce((s, x) => s + x.cents, 0);
      html += `<div class="day"><span>${lastDay.slice(5)} ${['日','一','二','三','四','五','六'][new Date(rec.ts).getDay()]}</span><span>支出 ${yuan(daySum)}</span></div>`;
    }
    html += `<div class="rec" data-id="${escAttr(rec.id)}">
      <span class="ic" style="background:${colorOf(rec.category)}">${escAttr(rec.category.slice(0, 1))}</span>
      <span class="mid">
        <span class="t1">${escAttr(rec.note || rec.category)}</span>
        <span class="t2">${escAttr(rec.category)} · ${escAttr(rec.account)}${rec.toAccount ? '→' + escAttr(rec.toAccount) : ''}${rec.source && rec.source !== 'panel' ? ' · ' + srcName(rec.source) : ''}</span>
      </span>
      <span class="amt ${rec.type === 'income' ? 'inc' : rec.type === 'transfer' ? 'tr' : 'exp'}">${rec.type === 'income' ? '+' : rec.type === 'expense' ? '-' : ''}${yuan(rec.cents)}</span>
    </div>`;
  }
  $('rows').innerHTML = html || `<div class="empty">这个月还没有记录<br>试试上方「记一笔」，或在对话里说「午饭 25」</div>`;
  $('listCount').textContent = `共 ${data.total} 笔 · 支出 ${yuan(data.summary.expense)} / 收入 ${yuan(data.summary.income)}`;
  $('trashN').textContent = (state.totalRecords || 0) - rowsTotalLive();
}
function rowsTotalLive() { return state ? state.report.allTime.count : 0; }
const srcName = (s) => ({ chat: '对话', panel: '面板', rule: '规则', screenshot: '识图', import: '导入', sync: '同步' }[s] || s);

$('rows').addEventListener('click', (e) => {
  const row = e.target.closest('.rec');
  if (!row) return;
  openEdit(row.dataset.id);
});

/* ---------------- 快速记账（本地规则） ---------------- */

let parseTimer = null;
$('qaText').addEventListener('input', () => {
  clearTimeout(parseTimer);
  const text = $('qaText').value.trim();
  if (!text) return hidePreview();
  parseTimer = setTimeout(() => previewParse(text), 260);
});
$('qaText').addEventListener('keydown', (e) => { if (e.key === 'Enter') doQuickAdd(); });
$('qaBtn').addEventListener('click', doQuickAdd);

async function previewParse(text) {
  let p;
  try { p = await post('/parse', { text }); } catch (e) { return hidePreview(); }
  pending = p;
  const parts = p.parts || {};
  $('pType').value = parts.type || 'expense';
  $('pAmount').value = parts.amount != null ? String(parts.amount) : '';
  $('pDate').value = tsToDay(parts.ts || Date.now());
  $('pNote').value = parts.note || '';
  if (parts.category) $('pCategory').value = parts.category;
  if (parts.account) $('pAccount').value = parts.account;
  syncToVisible();
  $('qaPrev').classList.add('show');
  // 预览展开会把下方图表顶出视野：主动滚进来，别让用户以为图表丢了
  $('qaPrev').scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  const miss = (p.missing || []).filter((m) => m !== 'amount');
  const chip = $('pMissing');
  if (miss.length) { chip.style.display = ''; chip.textContent = '请补：' + miss.map((m) => ({ toAccount: '对方账户', account: '账户' }[m] || m)).join('、'); }
  else if (!p.ok) { chip.style.display = ''; chip.textContent = p.hint || '没识别出金额'; }
  else { chip.style.display = 'none'; }
}

function hidePreview() { $('qaPrev').classList.remove('show'); pending = null; }
function syncToVisible() {
  const t = $('pType').value;
  $('pToWrap').style.display = t === 'transfer' ? '' : 'none';
}
$('pType').addEventListener('change', syncToVisible);

async function doQuickAdd() {
  const text = $('qaText').value.trim();
  if (!text) return toast('先说一句，比如「午饭35」', true);
  const canDirect = pending && pending.ok && !(pending.missing || []).length && pending.confidence === 'full';
  if (!canDirect) { await previewParse(text); return toast('先确认下面这几个字段'); }
  await commitPending(pending.parts);
}

async function commitPending(fields) {
  try {
    const amountInput = $('pAmount').value.trim();
    const out = await post('/records', {
      type: $('pType').value,
      amount: amountInput === '' ? (fields && fields.amount) : Number(amountInput),
      category: $('pCategory').value, account: $('pAccount').value, toAccount: $('pToAccount').value,
      note: $('pNote').value, ts: dayToTs($('pDate').value), source: 'panel',
    });
    toast(`已记 ${TYPE_CN[out.record.type]} ${yuan(out.record.cents)} 元`);
    $('qaText').value = '';
    hidePreview();
    month = out.record.month || month;
    await load(false);
  } catch (e) {
    toast(e.message, true);
  }
}
$('pSave').addEventListener('click', () => commitPending(pending && pending.parts));
$('pCancel').addEventListener('click', hidePreview);

/* ---------------- 编辑 / 删除 ---------------- */

function openEdit(id) {
  const rec = (state._cacheRecords || []).find((r) => r.id === id);
  if (!rec) return;
  editing = rec;
  $('editTitle').textContent = '编辑记录 · ' + (rec.day || '');
  $('eType').value = rec.type;
  $('eAmount').value = String(rec.cents / 100);
  $('eCategory').value = rec.category;
  $('eAccount').value = rec.account;
  $('eToAccount').value = rec.toAccount || '';
  $('eDate').value = tsToDay(rec.ts);
  $('eNote').value = rec.note || '';
  $('eToWrap').style.display = rec.type === 'transfer' ? '' : 'none';
  $('editMask').classList.add('show');
}
$('eType').addEventListener('change', () => { $('eToWrap').style.display = $('eType').value === 'transfer' ? '' : 'none'; });
$('eCancel').addEventListener('click', () => $('editMask').classList.remove('show'));
$('eSave').addEventListener('click', async () => {
  if (!editing) return;
  try {
    await patch('/records/' + encodeURIComponent(editing.id), {
      type: $('eType').value, amount: Number($('eAmount').value), category: $('eCategory').value,
      account: $('eAccount').value, toAccount: $('eToAccount').value, note: $('eNote').value, ts: dayToTs($('eDate').value),
    });
    $('editMask').classList.remove('show');
    toast('已更新');
    await load(false);
  } catch (e) { toast(e.message, true); }
});
$('eDelete').addEventListener('click', async () => {
  if (!editing) return;
  try {
    await del('/records/' + encodeURIComponent(editing.id));
    $('editMask').classList.remove('show');
    toast('已删除（可在回收站恢复）');
    await load(false);
  } catch (e) { toast(e.message, true); }
});

/* ---------------- 月份 / 标签 / 过滤器 ---------------- */

$('mPrev').addEventListener('click', () => { month = shiftMonth(month, -1); load(false); });
$('mNext').addEventListener('click', () => { month = shiftMonth(month, 1); load(false); });
$('mThis').addEventListener('click', () => { month = tsToDay(Date.now()).slice(0, 7); load(false); });

document.querySelectorAll('.tabs button').forEach((b) => b.addEventListener('click', () => {
  document.querySelectorAll('.tabs button').forEach((x) => x.classList.toggle('on', x === b));
  document.querySelectorAll('.tabpane').forEach((p) => p.classList.toggle('on', p.id === 'pane-' + b.dataset.tab));
}));

$('typeChips').addEventListener('click', (e) => {
  const chip = e.target.closest('.chip');
  if (!chip) return;
  typeFilter = chip.dataset.type;
  document.querySelectorAll('#typeChips .chip').forEach((x) => x.classList.toggle('on', x === chip));
  loadList();
});
['fCategory', 'fAccount'].forEach((id) => $(id).addEventListener('change', () => loadList()));
let qTimer = null;
$('fQ').addEventListener('input', () => { clearTimeout(qTimer); qTimer = setTimeout(loadList, 300); });
$('fReset').addEventListener('click', () => { $('fCategory').value = ''; $('fAccount').value = ''; $('fQ').value = ''; typeFilter = ''; document.querySelectorAll('#typeChips .chip').forEach((x, i) => x.classList.toggle('on', i === 0)); loadList(); });

$('btnBudget').addEventListener('click', openSettings);
$('btnSettings').addEventListener('click', openSettings);
function openSettings() {
  if (api && api.openPluginWindow) api.openPluginWindow('personal-ledger', 'settings');
  else location.href = location.pathname.replace(/panel\.html$/, 'settings.html');
}
$('btnClose').addEventListener('click', () => { if (api && api.closeCurrentWindow) api.closeCurrentWindow(); else window.close(); });

/* ---------------- 导出 ---------------- */

$('btnExport').addEventListener('click', async () => {
  try {
    for (const [path, name] of [[`/export.csv?month=${month}`, `随手记-${month}.csv`], ['/export.json', '随手记-备份.json']]) {
      const r = await fetch(API_BASE + PLUGIN + path);
      if (!r.ok) throw new Error('导出失败 HTTP ' + r.status);
      const blob = await r.blob();
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = name;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    }
    toast('已导出 CSV + JSON 备份（换机就靠这两个文件）');
  } catch (e) { toast(e.message, true); }
});

/* ---------------- 回收站 ---------------- */

$('btnTrash').addEventListener('click', async () => {
  try {
    const d = await request('/records?deleted=1&limit=200');
    if (!d.records.length) return toast('回收站是空的');
    const ids = d.records.map((r) => r.id);
    await post('/records/restore', { ids });
    toast(`已恢复 ${ids.length} 笔`);
    await load(false);
  } catch (e) { toast(e.message, true); }
});

/* ---------------- 启动 ---------------- */

month = tsToDay(Date.now()).slice(0, 7);
// 明细缓存：点击行编辑时需要完整记录，随 loadList 一起带上
const _origLoadList = loadList;
loadList = async function () {
  await _origLoadList();
  try {
    const d = await request(`/records?month=${month}&limit=2000`);
    state._cacheRecords = d.records;
  } catch { /* 列表已在上面渲染 */ }
};
load(false);
// 面板与对话可能同时改账本：靠 rev 轮询做最终一致（同 desktop-manager 的做法，代价极低）
setInterval(() => {
  request('/rev').then((d) => { if (state && d.rev !== state.rev) load(true); }).catch(() => {});
}, 15000);

/* ---------------- 内嵌协作（iframe 宿主） ---------------- */
// 面板是「固定视口 + main 内部滚动」的应用外壳，嵌进「效率」页某段时同样填满内容区、
// 自己滚，不该把整页撑高。这里只在 iframe 环境（window.parent !== window）下做两件事：
//  ① 首帧数据加载成功后 postMessage('yz:ledger:ready') —— 宿主据此收起 loading、确认鉴权与数据通路 OK；
//  ② 宿主若发 postMessage('yz:ledger:measure')，回报内容自然高度（供少数想要自适应的宿主）。
// 契约都用 '*'，纯浏览器 API，断网/零模型不受影响。独立窗口打开时 parent===self，不触发。
if (typeof window !== 'undefined' && window.parent && window.parent !== window) {
  const contentHeight = () => {
    const main = document.querySelector('main');
    const header = document.querySelector('header');
    return (main ? main.scrollHeight : 0) + (header ? header.offsetHeight : 0) + 8;
  };
  const say = (msg) => { try { window.parent.postMessage(Object.assign({ type: 'yz:ledger:' + msg }, msg === 'ready' ? {} : { height: contentHeight() }), '*'); } catch { /* 跨源受限忽略 */ } };
  // 就绪信号：等首轮 /state 落地后发一次（load 内部会渲染，这里轮询一个哨兵 DOM）
  let readySent = false;
  const markReady = () => { if (!readySent && document.querySelector('.kpi')) { readySent = true; say('ready'); } };
  const poll = setInterval(() => { markReady(); if (readySent) clearInterval(poll); }, 400);
  setTimeout(() => clearInterval(poll), 15000);
  window.addEventListener('load', markReady);
  // 宿主请求测量
  window.addEventListener('message', (e) => {
    const d = e.data;
    if (d && d.type === 'yz:ledger:measure') say('resize');
  });
}
