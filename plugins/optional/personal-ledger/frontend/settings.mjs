// 随手记 · 设置页（分类 / 账户 / 预算 / 提醒 / 导入导出）
// 同样零模型、零联网：只打本地 /api/plugin/personal-ledger/*。
const api = window.electronAPI || null;
const API_BASE = (api && api.apiBase) || (location.origin + '/api');
const PLUGIN = '/plugin/personal-ledger';
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

const AUTH_TOKEN = (() => {
  try { return new URLSearchParams(location.search).get('token') || ''; } catch { return ''; }
})();

async function request(path, opts) {
  const url = API_BASE + PLUGIN + path + (AUTH_TOKEN ? (path.includes('?') ? '&' : '?') + 'token=' + encodeURIComponent(AUTH_TOKEN) : '');
  const r = await fetch(url, Object.assign({ headers: { 'Content-Type': 'application/json' } }, opts || {}));
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.error) throw new Error(j.error || ('HTTP ' + r.status));
  return j.data;
}
const put = (p, body) => request(p, { method: 'PUT', body: JSON.stringify(body) });
const post = (p, body) => request(p, { method: 'POST', body: JSON.stringify(body || {}) });

function toast(msg, isErr) {
  const el = $('toast');
  el.textContent = msg;
  el.style.borderColor = isErr ? 'rgba(255,90,90,.35)' : 'rgba(255,255,255,.14)';
  el.classList.add('show');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => el.classList.remove('show'), isErr ? 3600 : 2200);
}
function stat(id, msg, isErr) {
  const el = $(id);
  if (!el) return;
  el.textContent = msg;
  el.className = 'status' + (isErr ? ' err' : '');
  clearTimeout(stat._t);
  stat._t = setTimeout(() => { el.textContent = ''; }, 3200);
}

let cats = [];
let accts = [];
let budgets = {};

/* ---------------- 分类 ---------------- */

function renderCats() {
  $('catList').innerHTML = cats.map((c, i) => `
    <div class="item" data-i="${i}">
      <input class="dot" type="color" value="${esc(c.color || '#64748b')}" data-f="color" title="颜色" />
      <input class="n" type="text" value="${esc(c.name)}" data-f="name" maxlength="24" />
      <select data-f="kind" style="width:74px">
        <option value="expense"${c.kind === 'expense' ? ' selected' : ''}>支出</option>
        <option value="income"${c.kind === 'income' ? ' selected' : ''}>收入</option>
      </select>
      <input class="k" type="text" value="${esc((c.keywords || []).join(' '))}" data-f="keywords" placeholder="识别关键词，空格分隔" />
      <button class="mini" data-act="del">删</button>
    </div>`).join('') || '<div class="item"><span class="k">暂无分类</span></div>';
}
$('catList').addEventListener('input', (e) => {
  const item = e.target.closest('.item');
  if (!item || !item.dataset.i) return;
  const c = cats[Number(item.dataset.i)];
  const f = e.target.dataset.f;
  if (!c || !f) return;
  if (f === 'keywords') c.keywords = e.target.value.split(/[\s,，]+/).filter(Boolean).slice(0, 40);
  else if (f === 'name') c.name = e.target.value.trim();
  else c[f] = e.target.value;
});
$('catList').addEventListener('click', (e) => {
  if (!e.target.matches('[data-act=del]')) return;
  const i = Number(e.target.closest('.item').dataset.i);
  if (cats.length <= 1) return toast('至少保留一个分类', true);
  cats.splice(i, 1);
  renderCats();
  renderBudgets();
});
$('addCat').addEventListener('click', () => {
  const name = $('newCat').value.trim();
  if (!name) return toast('先填分类名', true);
  if (cats.some((c) => c.name === name)) return toast('已有同名分类', true);
  cats.push({ name, kind: $('newCatKind').value, color: '#64748b', keywords: [] });
  $('newCat').value = '';
  renderCats();
  renderBudgets();
});
$('saveCat').addEventListener('click', async () => {
  try {
    const out = await put('/categories', { categories: cats });
    cats = out.categories;
    renderCats();
    renderBudgets();
    stat('stat3', '已保存');
  } catch (e) { stat('stat3', e.message, true); }
});

/* ---------------- 账户 ---------------- */

function renderAccs() {
  $('accList').innerHTML = accts.map((a, i) => `
    <div class="item" data-i="${i}">
      <input class="n" type="text" value="${esc(a.name)}" data-f="name" maxlength="24" />
      <select data-f="kind" style="width:96px">${['cash', 'wallet', 'bank', 'credit', 'other']
        .map((k) => `<option value="${k}"${(a.kind || 'other') === k ? ' selected' : ''}>${({ cash: '现金', wallet: '零钱', bank: '储蓄卡', credit: '信用卡', other: '其他' })[k]}</option>`).join('')}</select>
      <input type="number" step="0.01" value="${Number(a.initial) || 0}" data-f="initial" style="width:110px" title="初始余额" />
      <button class="mini" data-act="del">删</button>
    </div>`).join('') || '<div class="item"><span class="k">暂无账户</span></div>';
}
$('accList').addEventListener('input', (e) => {
  const item = e.target.closest('.item');
  if (!item || !item.dataset.i) return;
  const a = accts[Number(item.dataset.i)];
  const f = e.target.dataset.f;
  if (!a || !f) return;
  a[f] = f === 'initial' ? (Number(e.target.value) || 0) : e.target.value.trim();
});
$('accList').addEventListener('click', (e) => {
  if (!e.target.matches('[data-act=del]')) return;
  const i = Number(e.target.closest('.item').dataset.i);
  if (accts.length <= 1) return toast('至少保留一个账户', true);
  accts.splice(i, 1);
  renderAccs();
});
$('addAcc').addEventListener('click', () => {
  const name = $('newAcc').value.trim();
  if (!name) return toast('先填账户名', true);
  if (accts.some((a) => a.name === name)) return toast('已有同名账户', true);
  accts.push({ name, kind: 'other', initial: 0 });
  $('newAcc').value = '';
  renderAccs();
});
$('saveAcc').addEventListener('click', async () => {
  try {
    const out = await put('/accounts', { accounts: accts });
    accts = out.accounts;
    renderAccs();
    stat('stat4', '已保存');
  } catch (e) { stat('stat4', e.message, true); }
});

/* ---------------- 预算 ---------------- */

function renderBudgets() {
  $('budgetGrid').innerHTML = cats.filter((c) => c.kind === 'expense').map((c) => `
    <div class="bitem"><span>${esc(c.name)}</span>
      <input type="number" min="0" step="50" placeholder="0" data-cat="${esc(c.name)}" value="${budgets[c.name] != null ? budgets[c.name] : ''}" /></div>`).join('')
    || '<p class="hint">先加几个支出分类</p>';
}
$('saveBudget').addEventListener('click', async () => {
  const next = {};
  document.querySelectorAll('#budgetGrid input').forEach((inp) => {
    const v = Number(inp.value);
    if (inp.value !== '' && Number.isFinite(v) && v > 0) next[inp.dataset.cat] = v;
  });
  try {
    const out = await put('/budgets', { budgets: next });
    budgets = out.budgets;
    stat('stat5', `已保存，${(out.status || []).filter((s) => s.over).length} 项本月已超`);
  } catch (e) { stat('stat5', e.message, true); }
});

/* ---------------- 提醒设置 ---------------- */

async function saveSettings() {
  try {
    await put('/settings', {
      budgetWarn: Number($('budgetWarn').value) || 0.8,
      staleDays: Number($('staleDays').value) || 5,
      monthlyReview: $('monthlyReview').value === '1',
    });
    stat('stat6', '已保存');
  } catch (e) { stat('stat6', e.message, true); }
}
$('saveSettings').addEventListener('click', saveSettings);

/* ---------------- 导出 / 导入 ---------------- */

async function download(path, name) {
  const r = await fetch(API_BASE + PLUGIN + path);
  if (!r.ok) throw new Error('导出失败 HTTP ' + r.status);
  const blob = await r.blob();
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
$('expCsv').addEventListener('click', () => download('/export.csv', '随手记.csv').then(() => stat('stat1', '已导出 CSV')).catch((e) => stat('stat1', e.message, true)));
$('expJson').addEventListener('click', () => download('/export.json', '随手记-备份.json').then(() => stat('stat1', '已导出 JSON 备份')).catch((e) => stat('stat1', e.message, true)));

let importPayload = null;
$('impFile').addEventListener('change', async (e) => {
  const f = e.target.files && e.target.files[0];
  if (!f) return;
  $('impText').value = (await f.text()).slice(0, 400000);
});
async function doPreview(commit) {
  const text = $('impText').value.trim();
  if (!text) return stat('stat2', '先粘贴内容或选文件', true);
  let body;
  if (text[0] === '{' || text[0] === '[') {
    try { body = { records: Array.isArray(JSON.parse(text)) ? JSON.parse(text) : (JSON.parse(text).records || []) }; }
    catch { return stat('stat2', 'JSON 解析失败', true); }
  } else {
    body = { csv: text };
  }
  if (commit) {
    try {
      const out = await post('/import', Object.assign({}, body, { dryRun: false }));
      stat('stat2', `导入 ${out.added} 笔${out.duplicated ? '（跳过重复 ' + out.duplicated + '）' : ''}`);
      $('impInfo').textContent = out.errors && out.errors.length ? '跳过行：' + out.errors.slice(0, 5).map((x) => `第${x.line}行 ${x.error}`).join('；') : '';
      importPayload = null;
      $('impCommit').disabled = true;
    } catch (e) { stat('stat2', e.message, true); }
    return;
  }
  try {
    const out = await post('/import', Object.assign({}, body, { dryRun: true }));
    importPayload = body;
    $('impCommit').disabled = !out.willAdd;
    $('impInfo').textContent = `可入账 ${out.willAdd} 笔，重复 ${out.duplicated || 0} 笔，无法解析 ${out.invalid || (out.errors || []).length} 行。`
      + (out.errors && out.errors.length ? ' 例：' + out.errors.slice(0, 3).map((x) => `第${x.line}行 ${x.error}`).join('；') : '');
    stat('stat2', out.willAdd ? '预览完成，可确认导入' : '没有可导入的行', !out.willAdd);
  } catch (e) { stat('stat2', e.message, true); }
}
$('impPreview').addEventListener('click', () => doPreview(false));
$('impCommit').addEventListener('click', () => doPreview(true));

/* ---------------- 危险区 ---------------- */

$('purge').addEventListener('click', async () => {
  try {
    const out = await post('/records/purge');
    stat('stat7', out.removed ? `已彻底清除 ${out.removed} 笔回收站记录` : '回收站本来就是空的');
  } catch (e) { stat('stat7', e.message, true); }
});
$('resetAll').addEventListener('click', async () => {
  const word = prompt('输入 DELETE 确认删除全部账本（不可恢复，建议先导出 JSON）：');
  if (word !== 'DELETE') return toast('已取消');
  try {
    const out = await post('/reset', { confirmed: 'DELETE' });
    stat('stat7', `已清空 ${out.removed} 笔记录`);
    toast('账本已清空');
  } catch (e) { toast(e.message, true); }
});

$('btnPanel').addEventListener('click', () => {
  if (api && api.openPluginWindow) api.openPluginWindow('personal-ledger', 'panel');
  else location.href = location.pathname.replace(/settings\.html$/, 'panel.html');
});
$('btnClose').addEventListener('click', () => { if (api && api.closeCurrentWindow) api.closeCurrentWindow(); else window.close(); });

/* ---------------- 启动 ---------------- */

(async function boot() {
  try {
    const s = await request('/state');
    cats = (s.categories || []).map((c) => ({ ...c }));
    accts = (s.accounts || []).map((a) => ({ ...a }));
    budgets = s.budgets || {};
    $('budgetWarn').value = (s.settings && s.settings.budgetWarn) || 0.8;
    $('staleDays').value = (s.settings && s.settings.staleDays) || 5;
    $('monthlyReview').value = (s.settings && s.settings.monthlyReview === false) ? '0' : '1';
    renderCats();
    renderAccs();
    renderBudgets();
  } catch (e) {
    toast('读取失败：' + e.message, true);
  }
})();
