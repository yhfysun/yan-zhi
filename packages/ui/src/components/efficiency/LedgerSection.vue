<!-- 随手记 · 原生核心模块页（替代旧插件 iframe；与效率 hub 同一套观感） -->
<template>
  <div class="ledger-page" ref="rootEl">
    <div v-if="status" :class="['status', statusErr ? 'err' : '']">{{ status }}</div>

    <!-- 视图切换：概览（一屏）/ 明细（内部滚动） -->
    <div class="vswitch">
      <button :class="['vbtn', view === 'overview' ? 'on' : '']" @click="view = 'overview'">概览</button>
      <button :class="['vbtn', view === 'detail' ? 'on' : '']" @click="view = 'detail'">明细<span class="vbadge">{{ count }}</span></button>
    </div>

    <!-- KPI -->
    <div v-show="view === 'overview'" class="ov">
    <div class="kpis">
      <div class="kpi"><span class="kl">本月支出</span><span class="kv exp">{{ y(s.expense) }}</span></div>
      <div class="kpi"><span class="kl">本月收入</span><span class="kv inc">{{ y(s.income) }}</span></div>
      <div class="kpi"><span class="kl">结余</span><span class="kv" :class="s.net < 0 ? 'exp' : 'inc'">{{ y(s.net) }}</span></div>
      <div class="kpi"><span class="kl">环比</span><span class="kv">{{ mom }}</span></div>
    </div>

    <!-- 记一笔 -->
    <section class="card">
      <div class="row">
        <input v-model.trim="quick" class="q" placeholder="一句话记：中午吃饭35 / 昨天工资8000" @keyup.enter="doParse" />
        <VoiceInputButton @text="(t)=>quick = (quick ? quick + ' ' : '') + t" />
        <button class="btn ghost" :disabled="!quick" @click="doParse">解析</button>
      </div>
      <div class="row form">
        <div class="seg">
          <button v-for="t in TYPES" :key="t" :class="['chip', form.type === t ? 'on' : '']" @click="form.type = t">{{ typeLabel(t) }}</button>
        </div>
        <label class="amt-wrap"><input v-model="form.amount" class="amt" type="number" inputmode="decimal" placeholder="金额" /><span class="amt-unit">元</span></label>
        <el-select v-model="form.category" class="sel-es" placeholder="分类" size="default">
          <el-option v-for="c in categories" :key="c.name" :label="c.name" :value="c.name" />
        </el-select>
        <el-select v-model="form.account" class="sel-es" placeholder="账户" size="default">
          <el-option v-for="a in accounts" :key="a.name" :label="a.name" :value="a.name" />
        </el-select>
        <el-select v-if="form.type === 'transfer'" v-model="form.toAccount" class="sel-es" placeholder="转入账户" size="default">
          <el-option v-for="a in accounts" :key="a.name" :label="a.name" :value="a.name" />
        </el-select>
        <input v-model.trim="form.note" class="note" placeholder="备注" />
        <button class="btn primary" :disabled="!form.amount || saving" @click="add">{{ saving ? '…' : '记一笔' }}</button>
      </div>
    </section>

    <!-- 图表 -->
    <div class="grid2">
      <section class="card"><h4>支出分类</h4><div data-c="donut" /></section>
      <section class="card"><h4>本月每日</h4><div data-c="daily" /></section>
      <section class="card"><h4>逐月趋势</h4><div data-c="month" /></section>
      <section class="card"><h4>账户余额</h4><div data-c="bal" /></section>
    </div>
    </div>

    <!-- 明细：切到该视图才显示，列表区固定高度内部滚动 -->
    <section v-show="view === 'detail'" class="card detail-card">
      <div class="dhead">
        <h4>近期明细</h4>
        <div class="lfilters">
          <button v-for="f in LIST_FILTERS" :key="f.k" :class="['lchip', listFilter === f.k ? 'on' : '']" @click="listFilter = f.k">{{ f.label }}</button>
        </div>
        <span class="cnt">共 {{ count }} 笔</span>
      </div>
      <div class="rows">
        <div v-for="r in shownRecords" :key="r.id" class="rec">
          <span class="ic" :class="r.type === 'income' ? 'ic-inc' : r.type === 'transfer' ? 'ic-tr' : 'ic-exp'">{{ (r.category || r.type)[0] }}</span>
          <span class="mid">
            <span class="t1">{{ r.note || r.category || typeLabel(r.type) }}</span>
            <span class="t2">{{ r.day }} · {{ r.account }}{{ r.category ? ' · ' + r.category : '' }}</span>
          </span>
          <span class="amt" :class="r.type === 'income' ? 'inc' : r.type === 'transfer' ? 'tr' : 'exp'">
            {{ r.type === 'expense' ? '-' : r.type === 'income' ? '+' : '' }}{{ y(r.cents) }}
          </span>
          <button class="del" title="删除" @click="remove(r.id)">×</button>
        </div>
        <div v-if="!shownRecords.length" class="empty">{{ records.length ? '该类型暂无记录' : '还没有记录，先记一笔吧。' }}</div>
      </div>
    </section>
  </div>
</template>

<script setup lang="ts">
import { ref, reactive, computed, onMounted, nextTick } from 'vue';
import { api } from '../../api/client';
import { donut, dailyBars, monthlyTrend, hbars } from './ledger/charts.js';
import VoiceInputButton from '../common/VoiceInputButton.vue';

const TYPES = ['expense', 'income', 'transfer'];
const typeLabel = (t: string) => (t === 'income' ? '收入' : t === 'transfer' ? '转账' : '支出');
const y = (cents: number) => ((Number(cents) || 0) / 100).toFixed(2);

const status = ref(''); const statusErr = ref(false);
const view = ref<'overview' | 'detail'>('overview');
const saving = ref(false);
const quick = ref('');
const s = reactive({ expense: 0, income: 0, net: 0 });
const mom = ref('—');
const categories = ref<any[]>([]); const accounts = ref<any[]>([]);
const records = ref<any[]>([]); const count = ref(0);
const LIST_FILTERS = [{ k: 'all', label: '全部' }, { k: 'expense', label: '支出' }, { k: 'income', label: '收入' }, { k: 'transfer', label: '转账' }];
const listFilter = ref('all');
const shownRecords = computed(() => (listFilter.value === 'all' ? records.value : records.value.filter((r) => r.type === listFilter.value)));
const form = reactive({ type: 'expense', amount: '', category: '', account: '', toAccount: '', note: '' });

const rootEl = ref<HTMLElement>();

async function flash(msg: string, err = false) { status.value = msg; statusErr.value = err; setTimeout(() => { if (status.value === msg) status.value = ''; }, 2600); }

async function load() {
  try {
    const [rs, st, rp]: any[] = await Promise.all([
      api.get('/ledger/records').catch(() => null),
      api.get('/ledger/state').catch(() => null),
      api.get('/ledger/report').catch(() => null),
    ]);
    if (st?.data) { categories.value = st.data.categories || []; accounts.value = st.data.accounts || []; count.value = st.data.count || 0; }
    if (rp?.data?.report) {
      const r = rp.data.report;
      Object.assign(s, r.summary || {});
      if (r.bigMonthOverMonth) mom.value = `${r.bigMonthOverMonth.pct > 0 ? '+' : ''}${r.bigMonthOverMonth.pct}%`;
      records.value = (rs?.data?.items || []).filter((x: any) => !x.deleted).slice(0, 40);
      await nextTick();
      const q = (k: string) => rootEl.value?.querySelector(`[data-c="${k}"]`) as HTMLElement | null;
      const run = (name: string, fn: () => void) => { try { fn(); } catch (e) { console.error('[ledger-chart]', name, e); } };
      run('donut', () => donut(q('donut'), r.expenseByCategory, { centerLabel: '支出' }));
      run('daily', () => dailyBars(q('daily'), Array.isArray(r.daily) ? r.daily : (Array.isArray(r.daily?.days) ? r.daily.days : [])));
      run('month', () => monthlyTrend(q('month'), Array.isArray(r.monthly) ? r.monthly : []));
      run('bal', () => hbars(q('bal'), Array.isArray(r.balances) ? r.balances.map((b: any) => ({ key: b.account || b.key, cents: b.cents ?? b.balance })) : []));
    } else {
      records.value = (rs?.data?.items || []).filter((x: any) => !x.deleted).slice(0, 40);
    }
  } catch (e) { flash('加载失败：' + (e instanceof Error ? e.message : String(e)), true); }
}

async function add() {
  if (!form.amount) return; saving.value = true;
  const r: any = await api.post('/ledger/records', { type: form.type, amount: Number(form.amount), category: form.category, account: form.account, toAccount: form.toAccount, note: form.note }).catch((e: any) => ({ ok: false, error: e?.message }));
  saving.value = false;
  if (r?.ok === false) { flash(r.error || '记失败', true); return; }
  Object.assign(form, { amount: '', category: '', account: '', toAccount: '', note: '' }); quick.value = '';
  flash('已记一笔'); await load();
}

async function doParse() {
  if (!quick.value) return;
  const r: any = await api.post('/ledger/parse', { text: quick.value }).catch(() => null);
  const it = r?.data?.items?.[0];
  const p = it?.parts || it || {};
  const amt = p.amount ?? (p.cents != null ? p.cents / 100 : undefined);
  if (amt == null || amt === 0) { flash('没解析出金额，用下面表单补一下', true); return; }
  form.type = p.type || 'expense'; form.amount = String(amt); form.category = p.category || ''; form.account = p.account || ''; form.note = p.note || '';
  flash('已预填，确认无误点「记一笔」');
}

async function remove(id: string) {
  const r: any = await api.delete('/ledger/records/' + id).catch(() => ({ ok: false }));
  if (r?.ok) { flash('已删除'); await load(); } else flash('删除失败', true);
}

onMounted(load);
</script>

<style scoped>
.ledger-page { display: flex; flex-direction: column; height: 100%; overflow: hidden; box-sizing: border-box; padding: 12px 14px 16px; color: var(--yz-text, #e6ecf8); font-size: 13px; --el-text-color-regular: #e6ecf8; --el-text-color-primary: #e6ecf8; --el-text-color-placeholder: #98a2b3; --el-fill-color-blank: transparent; }
/* 视图切换 */
.vswitch { flex: none; display: inline-flex; gap: 3px; align-self: flex-start; padding: 3px; margin-bottom: 12px; background: rgba(255,255,255,.05); border: 1px solid rgba(255,255,255,.08); border-radius: 11px; }
.vbtn { border: none; background: transparent; color: #9aa6ba; font: inherit; font-size: 12.5px; padding: 6px 15px; border-radius: 8px; cursor: pointer; display: inline-flex; align-items: center; gap: 6px; }
.vbtn.on { background: rgba(122,150,255,.22); color: #fff; }
.vbadge { font-size: 11px; padding: 0 6px; border-radius: 9px; background: rgba(255,255,255,.12); color: #cfd8e8; }
.vbtn.on .vbadge { background: rgba(255,255,255,.22); color: #fff; }
/* 概览：填满剩余高度，内容多时自身可滚 */
.ov { flex: 1; min-height: 0; overflow-y: auto; }
/* 明细：占满高度，列表区内部滚动 */
.detail-card { flex: 1; min-height: 0; display: flex; flex-direction: column; margin-bottom: 0; overflow: hidden; }
.detail-card .rows { flex: 1; min-height: 0; overflow-y: auto; }
/* el-select 深色适配：选中值文字必须提亮，否则默认近黑色落在深底上看不清 */
.ledger-page :deep(.el-select__wrapper) { background: rgba(0,0,0,.22); box-shadow: 0 0 0 1px rgba(255,255,255,.13) inset; }
.ledger-page :deep(.el-select__wrapper.is-focused) { box-shadow: 0 0 0 1px var(--color-primary, #4f6bff) inset; }
.ledger-page :deep(.el-select__selection), .ledger-page :deep(.el-select__selected-item), .ledger-page :deep(.el-select__content), .ledger-page :deep(.el-select__input) { color: #e6ecf8; }
.ledger-page :deep(.el-select__placeholder) { color: #e6ecf8; }
.ledger-page :deep(.el-select__placeholder.is-transparent) { color: #7d889c; }
.amt-wrap { position: relative; display: inline-flex; align-items: center; }
.amt-unit { position: absolute; right: 9px; color: #98a2b3; font-size: 12px; pointer-events: none; }
.status { font-size: 12px; color: #7ef0b0; margin-bottom: 8px; min-height: 16px; }
.status.err { color: #ff9b9b; }
.kpis { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 10px; margin-bottom: 10px; }
.kpi { background: rgba(255,255,255,.04); border: 1px solid rgba(255,255,255,.07); border-radius: 12px; padding: 8px 12px; display: flex; flex-direction: column; gap: 3px; }
.kl { font-size: 11.5px; color: #8b97ab; }
.kv { font-size: 18px; font-weight: 700; font-variant-numeric: tabular-nums; }
.kv.exp { color: #ffa86b; } .kv.inc { color: #6ee7a8; }
.card { background: rgba(255,255,255,.03); border: 1px solid rgba(255,255,255,.07); border-radius: 14px; padding: 12px 14px; margin-bottom: 12px; }
.card h4 { margin: 0 0 8px; font-size: 13px; color: #cfd8e8; }
.row { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
.row.form { margin-top: 10px; }
.q { flex: 1; min-width: 160px; background: rgba(0,0,0,.22); border: 1px solid rgba(255,255,255,.13); color: #e6ecf8; border-radius: 9px; padding: 8px 11px; outline: none; }
.seg { display: flex; gap: 4px; }
.chip { font-size: 12px; padding: 6px 12px; border-radius: 20px; background: rgba(255,255,255,.07); color: #9aa6ba; cursor: pointer; border: 1px solid transparent; }
.chip.on { background: rgba(122,150,255,.22); color: #fff; border-color: rgba(122,150,255,.4); }
/* 明细筛选（全部/支出/收入/转账）：此前模板用了 .lfilters/.lchip 却没写样式 → 退化成浏览器默认浅灰按钮。补齐成与 .chip 同款的深色胶囊 */
.lfilters { display: inline-flex; gap: 4px; align-items: center; }
.lchip { font-size: 12px; padding: 4px 11px; border-radius: 20px; background: rgba(255,255,255,.07); color: #9aa6ba; cursor: pointer; border: 1px solid transparent; font: inherit; line-height: 1.4; }
.lchip:hover { color: #cfd8e8; background: rgba(255,255,255,.12); }
.lchip.on { background: rgba(122,150,255,.22); color: #fff; border-color: rgba(122,150,255,.4); }
.amt { width: 90px; } .sel-es { width: 112px; } .note { flex: 1; min-width: 90px; }
.amt, .note { background: rgba(0,0,0,.22); border: 1px solid rgba(255,255,255,.13); color: #e6ecf8; border-radius: 8px; padding: 7px 9px; font: inherit; outline: none; }
.btn { border: none; border-radius: 8px; padding: 8px 14px; font: inherit; font-size: 12.5px; cursor: pointer; }
.btn.primary { background: #4f6bff; color: #fff; } .btn.primary:disabled { opacity: .5; cursor: default; }
.btn.ghost { background: rgba(255,255,255,.10); color: #e6ecf8; border: 1px solid rgba(255,255,255,.16); }
.btn.ghost:disabled { opacity: .45; }
.grid2 { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
/* 一屏优先：图表卡片收紧、svg 限高，超出留内部空间 */
.grid2 .card { margin-bottom: 0; padding: 8px 11px 9px; }
.grid2 .card h4 { margin-bottom: 5px; }
.ov [data-c] { max-height: 144px; overflow: hidden; }
.ov .scrollx { display: flex; }
.ov .donut-wrap { padding: 0; }
.dhead { display: flex; justify-content: space-between; align-items: baseline; }
.cnt { font-size: 11.5px; color: #8b97ab; }
.rows { display: flex; flex-direction: column; }
.rec { display: grid; grid-template-columns: 24px 1fr auto 22px; gap: 9px; align-items: center; padding: 8px 2px; border-bottom: 1px solid rgba(255,255,255,.055); }
.ic { width: 24px; height: 24px; border-radius: 7px; display: grid; place-items: center; font-size: 11px; color: #0d1420; font-weight: 700; }
.ic-exp { background: #ffa86b; } .ic-inc { background: #6ee7a8; } .ic-tr { background: #8fb4ff; }
.mid { min-width: 0; }
.t1 { display: block; font-size: 12.8px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.t2 { display: block; font-size: 11px; color: #7d889c; margin-top: 2px; }
.amt-r, .rec .amt { font-size: 13.5px; font-weight: 600; font-variant-numeric: tabular-nums; }
.rec .amt.exp { color: #ffa86b; } .rec .amt.inc { color: #6ee7a8; } .rec .amt.tr { color: #8fb4ff; }
.del { background: transparent; border: none; color: #6d788c; cursor: pointer; font-size: 16px; } .del:hover { color: #ff9b9b; }
.empty { text-align: center; color: #6d788c; padding: 26px 0; }
@media (max-width: 760px) { .kpis { grid-template-columns: repeat(2, minmax(0, 1fr)); } .grid2 { grid-template-columns: 1fr; } }
</style>

<!-- 图表内部注入的类不是 scoped 命中的节点，这里用 .ledger-page 前缀收进本组件命名空间 -->
<style>
.ledger-page svg.chart-w { width: 100%; height: 118px; max-height: none; display: block; }
.ledger-page .ax { font-size: 9.5px; fill: #93a0b6; text-anchor: middle; }
.ledger-page .ax-y { fill: #8593aa; text-anchor: start; }
.ledger-page .gl { stroke: rgba(255,255,255,.07); stroke-width: 1; }
.ledger-page .ax-line { stroke: rgba(255,255,255,.16); stroke-width: 1; }
.ledger-page .chart-empty { color: #8b97ab; font-size: 12px; text-align: center; padding: 18px 0; }
.ledger-page .scrollx { overflow-x: auto; } .ledger-page .scrollx svg { min-width: 320px; }
.ledger-page .hint { font-size: 11px; color: #8b97ab; margin-top: 6px; }
.ledger-page .donut-wrap { display: flex; gap: 12px; align-items: center; flex-wrap: wrap; }
.ledger-page .donut { width: 124px; height: 124px; flex: none; }
.ledger-page .donut .dt { font-size: 9.5px; fill: #8d99ad; text-anchor: middle; }
.ledger-page .donut .dv { font-size: 16px; font-weight: 700; fill: #e6ecf8; text-anchor: middle; }
.ledger-page .legend { flex: 1; min-width: 0; }
.ledger-page .lg { display: grid; grid-template-columns: 8px minmax(0,1fr) auto 44px; align-items: center; gap: 7px; padding: 3px 0; font-size: 12px; }
.ledger-page .lg i { width: 8px; height: 8px; border-radius: 50%; }
.ledger-page .lg .ln { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ledger-page .lg .lv { color: #cfd8e8; font-variant-numeric: tabular-nums; margin-left: 6px; }
.ledger-page .lg .lp { color: #93a0b6; width: 48px; text-align: right; font-variant-numeric: tabular-nums; }
.ledger-page .hb-list { display: flex; flex-direction: column; gap: 8px; }
.ledger-page .hb { display: grid; grid-template-columns: 84px 1fr 68px; gap: 8px; align-items: center; font-size: 12px; }
.ledger-page .hb .hn { color: #b9c5d8; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ledger-page .hb .ht { height: 8px; background: rgba(255,255,255,.07); border-radius: 5px; overflow: hidden; }
.ledger-page .hb .ht i { display: block; height: 100%; border-radius: 5px; }
.ledger-page .hb .hv { text-align: right; font-variant-numeric: tabular-nums; color: #cfd8e8; }
.ledger-page .hb .hv.neg { color: #ff9b9b; }
</style>
