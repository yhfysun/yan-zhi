<!-- 随手记 · 原生核心模块页（替代旧插件 iframe；与效率 hub 同一套观感） -->
<template>
  <div class="ledger-page" ref="rootEl">
    <div v-if="status" :class="['status', statusErr ? 'err' : '']">{{ status }}</div>

    <!-- 视图切换与账单操作分组，避免主操作和同步入口混成一排链接 -->
    <div class="ledger-toolbar">
      <div class="vswitch" role="tablist" aria-label="随手记视图">
        <button type="button" role="tab" :aria-selected="view === 'overview'" :class="['vbtn', view === 'overview' ? 'on' : '']" @click="view = 'overview'">概览</button>
        <button type="button" role="tab" :aria-selected="view === 'detail'" :class="['vbtn', view === 'detail' ? 'on' : '']" @click="view = 'detail'">明细<span class="vbadge">{{ count }}</span></button>
      </div>
      <div class="ledger-actions">
        <button type="button" class="tool-btn primary" @click="pickBillFile">
          <Upload :size="15" />导入账单
        </button>
        <el-dropdown trigger="click" @command="onSyncCommand">
          <button type="button" class="tool-btn">
            <RefreshCw :size="15" />同步账单<ChevronDown :size="14" />
          </button>
          <template #dropdown>
            <el-dropdown-menu>
              <el-dropdown-item command="alipay">支付宝官方账单</el-dropdown-item>
              <el-dropdown-item command="wechat">微信支付商户账单</el-dropdown-item>
              <el-dropdown-item command="taobao">淘宝已卖出订单</el-dropdown-item>
            </el-dropdown-menu>
          </template>
        </el-dropdown>
      </div>
      <input ref="billFileRef" type="file" accept=".csv,.txt,text/csv" style="display:none" @change="onBillFile" />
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
        <el-select v-model="form.category" class="sel-es" placeholder="分类" size="default" title="可选择，也可直接输入新分类" filterable allow-create default-first-option clearable>
          <el-option v-for="c in categories" :key="c.name" :label="c.name" :value="c.name" />
        </el-select>
        <el-select v-model="form.account" class="sel-es" placeholder="账户" size="default" title="可选择，也可直接输入新账户" filterable allow-create default-first-option clearable>
          <el-option v-for="a in accounts" :key="a.name" :label="a.name" :value="a.name" />
        </el-select>
        <el-select v-if="form.type === 'transfer'" v-model="form.toAccount" class="sel-es" placeholder="转入账户" size="default" title="可选择，也可直接输入新账户" filterable allow-create default-first-option clearable>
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

    <!-- 账单导入预览：解析结果可逐条改分类/收支，确认后入库（按交易单号去重） -->
    <div v-if="impOpen" class="imp-mask" @click.self="closeImport">
      <div class="imp-panel" role="dialog" aria-modal="true" aria-label="账单导入预览">
        <div class="imp-head">
          <strong>导入账单</strong>
          <span class="imp-sub">{{ impSummary }}</span>
          <button class="imp-x" @click="closeImport">×</button>
        </div>
        <div v-if="impBusy" class="imp-busy">解析中…</div>
        <div v-else-if="impError" class="imp-err">
          {{ impError }}
          <div v-if="impHeaders.length" class="imp-map">
            <p>手动指定列（用于美团/淘宝等非标准账单）：</p>
            <div class="imp-map-grid">
              <label v-for="f in MAP_FIELDS" :key="f.k">
                {{ f.label }}
                <select v-model="impColumnMap[f.k]">
                  <option value="">（不映射）</option>
                  <option v-for="(h, i) in impHeaders" :key="i" :value="h">{{ h }}</option>
                </select>
              </label>
            </div>
            <button class="btn primary" @click="rePreview">按此重新解析</button>
          </div>
        </div>
        <div v-else class="imp-body">
          <div class="imp-thead"><span>日期</span><span>说明</span><span>收支</span><span>金额</span><span>分类</span><span>账户</span><span></span></div>
          <div class="imp-rows">
            <div v-for="(r, i) in impRows" :key="r.key" class="imp-row">
              <span class="imp-day">{{ r.day }}</span>
              <span class="imp-note" :title="r.note">{{ r.note }}</span>
              <select v-model="r.type" class="imp-type">
                <option value="expense">支出</option>
                <option value="income">收入</option>
              </select>
              <span class="imp-amt">{{ (r.cents / 100).toFixed(2) }}</span>
              <input v-model="r.category" class="imp-cat" list="imp-cats" placeholder="分类" />
              <input v-model="r.account" class="imp-acc" list="imp-accs" placeholder="账户" />
              <button class="imp-del" title="不导入这笔" @click="impRows.splice(i, 1)">×</button>
            </div>
          </div>
          <datalist id="imp-cats"><option v-for="c in categories" :key="c.name" :value="c.name" /></datalist>
          <datalist id="imp-accs"><option v-for="a in accounts" :key="a.name" :value="a.name" /></datalist>
        </div>
        <div class="imp-foot">
          <button class="btn ghost" @click="closeImport">取消</button>
          <button class="btn primary" :disabled="!impRows.length || impCommitting" @click="commitImport">
            {{ impCommitting ? '导入中…' : `确认导入 ${impRows.length} 笔` }}
          </button>
        </div>
      </div>
    </div>

    <!-- 支付宝官方商家账单同步：首次填 AppID/应用私钥/支付宝公钥（只存本地），之后选账单类型+日期一键拉取 -->
    <div v-if="apOpen" class="imp-mask" @click.self="apOpen = false">
      <div class="imp-panel ap-panel" role="dialog" aria-modal="true" aria-label="支付宝账单同步">
        <div class="imp-head">
          <strong>支付宝账单同步</strong>
          <span class="imp-sub">官方商家账单接口</span>
          <button class="imp-x" @click="apOpen = false">×</button>
        </div>
        <div class="ap-body">
          <div v-if="!apCfg.configured || apEditing" class="ap-form">
            <label>AppID<input v-model="apCfg.appId" placeholder="开放平台应用 AppID" /></label>
            <label>应用私钥（RSA2）<input v-model="apCfg.privateKey" :placeholder="apCfg.hasPrivateKey ? '（已保存，留空则不改）' : '粘贴应用私钥'" /></label>
            <label>支付宝公钥（可选，验签）<input v-model="apCfg.alipayPublicKey" placeholder="粘贴支付宝公钥" /></label>
            <div class="ap-guide">
              <div class="ap-guide-h">需要准备（<a href="https://open.alipay.com" target="_blank" rel="noreferrer">支付宝开放平台</a>）</div>
              <ol>
                <li>登录后「创建应用」，拿到 <b>AppID</b>；应用需<b>签约</b>当面付/收钱码/经营码等收款产品（对应下方账单类型才有数据）。</li>
                <li>「开发设置 → 接口加签方式」选 <b>RSA2</b>，用官方密钥工具生成密钥对；<b>应用公钥</b>上传后，平台返回的<b>支付宝公钥</b>填这里（可选，用于验签）。</li>
                <li>把生成的<b>应用私钥</b>粘贴进来。私钥仅存本机、保存后不再回显。</li>
              </ol>
            </div>
            <div class="ap-tip">注：这里同步的是你作为<b>收款方（商家）</b>的账务/交易账单；个人消费账单请用 App 里「账单→发送到邮箱」导出 CSV 后用「导入账单」。</div>
            <div class="ap-actions">
              <button v-if="apCfg.configured && !apEditing" class="btn ghost" @click="apEditing = false">取消</button>
              <button class="btn primary" :disabled="apBusy" @click="saveAlipayConfig">保存配置</button>
            </div>
          </div>
          <div v-else class="ap-run">
            <div class="ap-row">
              <span>账单类型</span>
              <select v-model="apBillType">
                <option value="signcustomer">账务账单（余额收支）</option>
                <option value="trade">交易账单（收单流水）</option>
              </select>
            </div>
            <div class="ap-row">
              <span>账单日期</span>
              <input v-model="apBillDate" placeholder="yyyy-MM-dd 或 yyyy-MM" />
            </div>
            <div class="ap-actions">
              <button class="btn ghost" @click="apEditing = true">修改配置</button>
              <button class="btn primary" :disabled="apBusy || !apBillDate" @click="runAlipaySync">{{ apBusy ? '拉取中…' : '拉取并导入' }}</button>
            </div>
          </div>
          <div v-if="apMsg" class="ap-msg" :class="{ err: apMsgErr }">{{ apMsg }}</div>
        </div>
      </div>
    </div>

    <!-- 微信支付官方商户账单（APIv3）：资金账单=收支流水 / 交易账单=收单 -->
    <div v-if="wcOpen" class="imp-mask" @click.self="wcOpen = false">
      <div class="imp-panel ap-panel" role="dialog" aria-modal="true" aria-label="微信账单同步">
        <div class="imp-head">
          <strong>微信账单同步</strong>
          <span class="imp-sub">官方商户 APIv3 接口</span>
          <button class="imp-x" @click="wcOpen = false">×</button>
        </div>
        <div class="ap-body">
          <div v-if="!wcCfg.configured || wcEditing" class="ap-form">
            <label>商户号（mchid）<input v-model="wcCfg.mchId" placeholder="微信支付商户号，10 位数字" /></label>
            <label>商户API证书序列号（serial_no）<input v-model="wcCfg.serialNo" placeholder="API 证书的序列号" /></label>
            <label>商户API私钥<textarea v-model="wcCfg.apiPrivateKey" rows="3" :placeholder="wcCfg.hasPrivateKey ? '（已保存，留空则不改）' : '粘贴 apiclient_key.pem 内容（含 BEGIN/END）'" /></label>
            <div class="ap-guide">
              <div class="ap-guide-h">需要准备（<a href="https://pay.weixin.qq.com" target="_blank" rel="noreferrer">微信支付商户平台</a>）</div>
              <ol>
                <li>有<b>微信支付商户号</b>（个人收款码不算商户，需在商户平台开通收单/经营）。</li>
                <li>「账户中心 → API安全」申请 <b>API 证书</b>，下载得到 <b>apiclient_key.pem</b>（即商户API私钥）与<b>证书序列号</b>。</li>
                <li>账单接口<b>仅支持近 3 个月</b>，且当日账单需<b>次日 10 点后</b>才生成。</li>
              </ol>
            </div>
            <div class="ap-tip">注：这是你作为<b>收款方（商户）</b>的资金/交易账单；个人消费明细需在微信「账单→下载账单」导出 CSV 后用「导入账单」。</div>
            <div class="ap-actions">
              <button v-if="wcCfg.configured && !wcEditing" class="btn ghost" @click="wcEditing = false">取消</button>
              <button class="btn primary" :disabled="wcBusy" @click="saveWechatConfig">保存配置</button>
            </div>
          </div>
          <div v-else class="ap-run">
            <div class="ap-row">
              <span>账单类型</span>
              <select v-model="wcKind">
                <option value="fund">资金账单（收支流水）</option>
                <option value="trade">交易账单（收单流水）</option>
              </select>
            </div>
            <div class="ap-row">
              <span>账单日期</span>
              <input v-model="wcBillDate" type="date" />
            </div>
            <div class="ap-actions">
              <button class="btn ghost" @click="wcEditing = true">修改配置</button>
              <button class="btn primary" :disabled="wcBusy || !wcBillDate" @click="runWechatSync">{{ wcBusy ? '拉取中…' : '拉取并导入' }}</button>
            </div>
          </div>
          <div v-if="wcMsg" class="ap-msg" :class="{ err: wcMsgErr }">{{ wcMsg }}</div>
        </div>
      </div>
    </div>

    <!-- 淘宝开放平台 TOP：卖家已卖出订单（店铺收入） -->
    <div v-if="tbOpen" class="imp-mask" @click.self="tbOpen = false">
      <div class="imp-panel ap-panel" role="dialog" aria-modal="true" aria-label="淘宝账单同步">
        <div class="imp-head">
          <strong>淘宝同步</strong>
          <span class="imp-sub">开放平台 TOP · 已卖出订单</span>
          <button class="imp-x" @click="tbOpen = false">×</button>
        </div>
        <div class="ap-body">
          <div v-if="!tbCfg.configured || tbEditing" class="ap-form">
            <label>App Key<input v-model="tbCfg.appKey" placeholder="开放平台应用的 app_key" /></label>
            <label>App Secret<input v-model="tbCfg.appSecret" :placeholder="tbCfg.hasSecret ? '（已保存，留空则不改）' : '粘贴 app_secret'" type="password" /></label>
            <label>Session（access_token）<input v-model="tbCfg.session" :placeholder="tbCfg.hasSession ? '（已保存，留空则不改）' : '店铺授权后的 access_token'" type="password" /></label>
            <div class="ap-guide">
              <div class="ap-guide-h">需要准备（<a href="https://open.taobao.com" target="_blank" rel="noreferrer">淘宝开放平台</a>）</div>
              <ol>
                <li>用<b>店铺账号</b>在开放平台<b>创建应用</b>，拿到 <b>app_key</b> 与 <b>app_secret</b>。</li>
                <li>为应用申请「交易」相关 API 权限（<b>taobao.trades.sold.get</b>）。</li>
                <li>完成<b>店铺授权</b>，取得 <b>access_token</b>（即 session）填入。<b>access_token 有有效期</b>，过期需重新授权更新。</li>
              </ol>
            </div>
            <div class="ap-tip">注：拉取的是你<b>店铺卖出</b>的订单（卖家收入）。买家个人购物账单官方无公开接口，无法自动同步。</div>
            <div class="ap-actions">
              <button v-if="tbCfg.configured && !tbEditing" class="btn ghost" @click="tbEditing = false">取消</button>
              <button class="btn primary" :disabled="tbBusy" @click="saveTaobaoConfig">保存配置</button>
            </div>
          </div>
          <div v-else class="ap-run">
            <div class="ap-row">
              <span>起</span>
              <input v-model="tbFrom" type="date" />
            </div>
            <div class="ap-row">
              <span>止</span>
              <input v-model="tbTo" type="date" />
            </div>
            <div class="ap-actions">
              <button class="btn ghost" @click="tbEditing = true">修改配置</button>
              <button class="btn primary" :disabled="tbBusy || !tbFrom || !tbTo" @click="runTaobaoSync">{{ tbBusy ? '拉取中…' : '拉取并导入' }}</button>
            </div>
          </div>
          <div v-if="tbMsg" class="ap-msg" :class="{ err: tbMsgErr }">{{ tbMsg }}</div>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, reactive, computed, onMounted, nextTick } from 'vue';
import { api } from '../../api/client';
import { donut, dailyBars, monthlyTrend, hbars } from './ledger/charts.js';
import VoiceInputButton from '../common/VoiceInputButton.vue';
import { ChevronDown, RefreshCw, Upload } from 'lucide-vue-next';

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

// ── 账单导入（支付宝/微信/通用 CSV）：选文件→解码→预览可改→确认入库 ──
const billFileRef = ref<HTMLInputElement>();
const impOpen = ref(false);
const impBusy = ref(false);
const impCommitting = ref(false);
const impError = ref('');
const impRows = ref<any[]>([]);
const impHeaders = ref<string[]>([]);
const impColumnMap = reactive<Record<string, string>>({});
const impMeta = reactive({ skipped: 0, dup: 0, platform: '' });
const MAP_FIELDS = [
  { k: 'time', label: '时间列' }, { k: 'amount', label: '金额列' }, { k: 'direction', label: '收/支列' },
  { k: 'counterparty', label: '交易对方' }, { k: 'product', label: '商品说明' }, { k: 'fileCategory', label: '分类列' },
  { k: 'payMethod', label: '支付方式' }, { k: 'txnId', label: '交易单号' },
];
const impSummary = computed(() => {
  if (impError.value) return '';
  const parts: string[] = [];
  if (impMeta.platform) parts.push(impMeta.platform === 'alipay' ? '支付宝' : impMeta.platform === 'wechat' ? '微信' : '通用');
  parts.push(`${impRows.value.length} 笔可导入`);
  if (impMeta.dup) parts.push(`跳过重复 ${impMeta.dup}`);
  if (impMeta.skipped) parts.push(`忽略非收支 ${impMeta.skipped}`);
  return parts.join(' · ');
});

function pickBillFile() { billFileRef.value?.click(); }
function onSyncCommand(command: string) {
  if (command === 'alipay') openAlipay();
  else if (command === 'wechat') openWechat();
  else if (command === 'taobao') openTaobao();
}

// 浏览器解码：先 UTF-8，出现替换符(乱码)再回退 GBK（支付宝/微信偶发 GBK）。
async function decodeBill(buf: ArrayBuffer): Promise<string> {
  const utf8 = new TextDecoder('utf-8', { fatal: false }).decode(buf);
  if (!utf8.includes('\uFFFD')) return utf8.replace(/^\uFEFF/, '');
  try { return new TextDecoder('gbk').decode(buf); } catch { return utf8.replace(/^\uFFFD/g, ''); }
}

async function onBillFile(e: Event) {
  const input = e.target as HTMLInputElement;
  const file = input.files?.[0];
  if (!file) return;
  impOpen.value = true; impBusy.value = true; impError.value = ''; impRows.value = [];
  impHeaders.value = []; Object.keys(impColumnMap).forEach((k) => delete impColumnMap[k]);
  try {
    const text = await decodeBill(await file.arrayBuffer());
    await runPreview(text);
  } catch (err) {
    impError.value = '读取文件失败：' + (err instanceof Error ? err.message : String(err));
  } finally {
    impBusy.value = false;
    input.value = '';
  }
}

// 预览结果暂存原始文本，供「手动指定列」后重解析复用。
let impRawText = '';
async function runPreview(text?: string) {
  if (text !== undefined) impRawText = text;
  impBusy.value = true; impError.value = '';
  try {
    const r: any = await api.post('/ledger/import/preview', { text: impRawText, columnMap: impColumnMap });
    const d = r?.data || {};
    if (d.ok) {
      impRows.value = d.records || [];
      impMeta.skipped = (d.skipped || []).length;
      impMeta.dup = d.dupSkipped || 0;
      impMeta.platform = d.detectedPlatform || '';
      impHeaders.value = d.headers || [];
      if (!impRows.value.length) impError.value = '没解析出可导入的记录（可能都是非收支，或列没对上）';
    } else {
      impHeaders.value = d.headers || [];
      impError.value = d.error || '解析失败';
    }
  } catch (e) {
    impError.value = '解析失败：' + (e instanceof Error ? e.message : String(e));
  } finally { impBusy.value = false; }
}

async function rePreview() { await runPreview(); }
function closeImport() { impOpen.value = false; impRows.value = []; impError.value = ''; }

async function commitImport() {
  if (!impRows.value.length) return;
  impCommitting.value = true;
  try {
    const r: any = await api.post('/ledger/import/commit', { items: impRows.value });
    const d = r?.data || {};
    flash(`已导入 ${d.added || 0} 笔${d.dupSkipped ? `，跳过重复 ${d.dupSkipped}` : ''}`);
    closeImport();
    await load();
  } catch (e) {
    flash('导入失败：' + (e instanceof Error ? e.message : String(e)), true);
  } finally { impCommitting.value = false; }
}

// ── 支付宝官方商家账单同步 ──
const apOpen = ref(false);
const apEditing = ref(false);
const apBusy = ref(false);
const apMsg = ref('');
const apMsgErr = ref(false);
const apBillType = ref('signcustomer');
const apBillDate = ref('');
const apCfg = reactive({ appId: '', privateKey: '', alipayPublicKey: '', hasPrivateKey: false, configured: false });

async function openAlipay() {
  apOpen.value = true; apMsg.value = ''; apEditing.value = false;
  try {
    const r: any = await api.get('/ledger/alipay/config');
    apCfg.appId = r?.appId || ''; apCfg.alipayPublicKey = r?.alipayPublicKey || '';
    apCfg.hasPrivateKey = !!r?.hasPrivateKey; apCfg.configured = !!r?.configured;
    apCfg.privateKey = ''; // 私钥不回传，留空
    if (!apCfg.configured) apEditing.value = true;
  } catch (e) { apMsg.value = '读取配置失败：' + (e instanceof Error ? e.message : String(e)); apMsgErr.value = true; }
}

async function saveAlipayConfig() {
  apBusy.value = true; apMsg.value = ''; apMsgErr.value = false;
  try {
    const body: any = { appId: apCfg.appId, alipayPublicKey: apCfg.alipayPublicKey };
    if (apCfg.privateKey.trim()) body.privateKey = apCfg.privateKey.trim();
    const r: any = await api.put('/ledger/alipay/config', body);
    apCfg.configured = !!r?.configured; apCfg.hasPrivateKey = !!r?.configured; apCfg.privateKey = '';
    apEditing.value = false;
    apMsg.value = '配置已保存'; apMsgErr.value = false;
  } catch (e) { apMsg.value = '保存失败：' + (e instanceof Error ? e.message : String(e)); apMsgErr.value = true; }
  finally { apBusy.value = false; }
}

async function runAlipaySync() {
  if (!apBillDate.value) return;
  apBusy.value = true; apMsg.value = ''; apMsgErr.value = false;
  try {
    const r: any = await api.post('/ledger/alipay/sync', { billType: apBillType.value, billDate: apBillDate.value });
    if (r?.ok) {
      apMsg.value = `已导入 ${r.added || 0} 笔，跳过重复 ${r.dupSkipped || 0}，忽略非收支 ${r.skipped || 0}`;
      apMsgErr.value = false;
      await load();
    } else {
      apMsg.value = r?.error || '同步失败'; apMsgErr.value = true;
    }
  } catch (e) { apMsg.value = '同步失败：' + (e instanceof Error ? e.message : String(e)); apMsgErr.value = true; }
  finally { apBusy.value = false; }
}

// 微信商户账单（APIv3）
const wcOpen = ref(false);
const wcEditing = ref(false);
const wcBusy = ref(false);
const wcMsg = ref('');
const wcMsgErr = ref(false);
const wcKind = ref('fund');
const wcBillDate = ref('');
const wcCfg = reactive({ mchId: '', serialNo: '', apiPrivateKey: '', hasPrivateKey: false, configured: false });

async function openWechat() {
  wcOpen.value = true; wcMsg.value = ''; wcEditing.value = false;
  try {
    const r: any = await api.get('/ledger/wechat/config');
    wcCfg.mchId = r?.mchId || ''; wcCfg.serialNo = r?.serialNo || '';
    wcCfg.hasPrivateKey = !!r?.hasPrivateKey; wcCfg.configured = !!r?.configured;
    wcCfg.apiPrivateKey = '';
    if (!wcCfg.configured) wcEditing.value = true;
  } catch (e) { wcMsg.value = '读取配置失败：' + (e instanceof Error ? e.message : String(e)); wcMsgErr.value = true; }
}

async function saveWechatConfig() {
  wcBusy.value = true; wcMsg.value = ''; wcMsgErr.value = false;
  try {
    const body: any = { mchId: wcCfg.mchId, serialNo: wcCfg.serialNo };
    if (wcCfg.apiPrivateKey.trim()) body.apiPrivateKey = wcCfg.apiPrivateKey.trim();
    const r: any = await api.put('/ledger/wechat/config', body);
    wcCfg.configured = !!r?.configured; wcCfg.hasPrivateKey = !!r?.configured; wcCfg.apiPrivateKey = '';
    wcEditing.value = false;
    wcMsg.value = '配置已保存'; wcMsgErr.value = false;
  } catch (e) { wcMsg.value = '保存失败：' + (e instanceof Error ? e.message : String(e)); wcMsgErr.value = true; }
  finally { wcBusy.value = false; }
}

async function runWechatSync() {
  if (!wcBillDate.value) return;
  wcBusy.value = true; wcMsg.value = ''; wcMsgErr.value = false;
  try {
    const r: any = await api.post('/ledger/wechat/sync', { kind: wcKind.value, billDate: wcBillDate.value });
    if (r?.ok) {
      wcMsg.value = `已导入 ${r.added || 0} 笔，跳过重复 ${r.dupSkipped || 0}，忽略非收支 ${r.skipped || 0}`;
      wcMsgErr.value = false;
      await load();
    } else {
      wcMsg.value = r?.error || '同步失败'; wcMsgErr.value = true;
    }
  } catch (e) { wcMsg.value = '同步失败：' + (e instanceof Error ? e.message : String(e)); wcMsgErr.value = true; }
  finally { wcBusy.value = false; }
}

// 淘宝 TOP 已卖出订单
const tbOpen = ref(false);
const tbEditing = ref(false);
const tbBusy = ref(false);
const tbMsg = ref('');
const tbMsgErr = ref(false);
const tbFrom = ref('');
const tbTo = ref('');
const tbCfg = reactive({ appKey: '', appSecret: '', session: '', hasSecret: false, hasSession: false, configured: false });

async function openTaobao() {
  tbOpen.value = true; tbMsg.value = ''; tbEditing.value = false;
  try {
    const r: any = await api.get('/ledger/taobao/config');
    tbCfg.appKey = r?.appKey || '';
    tbCfg.hasSecret = !!r?.hasSecret; tbCfg.hasSession = !!r?.hasSession; tbCfg.configured = !!r?.configured;
    tbCfg.appSecret = ''; tbCfg.session = '';
    if (!tbCfg.configured) tbEditing.value = true;
  } catch (e) { tbMsg.value = '读取配置失败：' + (e instanceof Error ? e.message : String(e)); tbMsgErr.value = true; }
}

async function saveTaobaoConfig() {
  tbBusy.value = true; tbMsg.value = ''; tbMsgErr.value = false;
  try {
    const body: any = { appKey: tbCfg.appKey };
    if (tbCfg.appSecret.trim()) body.appSecret = tbCfg.appSecret.trim();
    if (tbCfg.session.trim()) body.session = tbCfg.session.trim();
    const r: any = await api.put('/ledger/taobao/config', body);
    tbCfg.configured = !!r?.configured; tbCfg.appSecret = ''; tbCfg.session = '';
    tbEditing.value = false;
    tbMsg.value = '配置已保存'; tbMsgErr.value = false;
  } catch (e) { tbMsg.value = '保存失败：' + (e instanceof Error ? e.message : String(e)); tbMsgErr.value = true; }
  finally { tbBusy.value = false; }
}

async function runTaobaoSync() {
  if (!tbFrom.value || !tbTo.value) return;
  tbBusy.value = true; tbMsg.value = ''; tbMsgErr.value = false;
  try {
    const r: any = await api.post('/ledger/taobao/sync', { from: tbFrom.value, to: tbTo.value });
    if (r?.ok) {
      tbMsg.value = `已导入 ${r.added || 0} 笔，跳过重复 ${r.dupSkipped || 0}（拉取 ${r.fetched || 0} 单）`;
      tbMsgErr.value = false;
      await load();
    } else {
      tbMsg.value = r?.error || '同步失败'; tbMsgErr.value = true;
    }
  } catch (e) { tbMsg.value = '同步失败：' + (e instanceof Error ? e.message : String(e)); tbMsgErr.value = true; }
  finally { tbBusy.value = false; }
}

onMounted(load);
</script>

<style scoped>
.ledger-page {
  display: flex;
  flex-direction: column;
  height: 100%;
  overflow: hidden;
  box-sizing: border-box;
  padding: 14px;
  color: var(--color-text);
  font-size: 13px;
}

.ledger-toolbar {
  display: flex;
  flex: none;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin-bottom: 12px;
}

.vswitch {
  display: inline-flex;
  flex: none;
  flex-wrap: wrap;
  align-self: flex-start;
  gap: 3px;
  max-width: 100%;
  padding: 3px;
  border: 1px solid var(--glass-border, var(--color-border));
  border-radius: var(--radius-card);
  background: var(--color-surface);
}

.ledger-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-left: auto;
}

.ledger-actions :deep(.el-dropdown) { display: inline-flex; }

.tool-btn {
  display: inline-flex;
  min-height: 36px;
  align-items: center;
  gap: 6px;
  padding: 0 12px;
  border: 1px solid var(--glass-border, var(--color-border));
  border-radius: var(--radius-sm);
  background: var(--color-surface);
  color: var(--color-text-secondary);
  cursor: pointer;
  font: inherit;
  font-size: 12.5px;
  font-weight: 600;
}

.tool-btn:hover {
  border-color: color-mix(in srgb, var(--color-primary) 30%, var(--glass-border, var(--color-border)));
  background: var(--color-surface-hover);
  color: var(--color-text);
}

.tool-btn.primary {
  border-color: color-mix(in srgb, var(--color-primary) 32%, var(--glass-border, var(--color-border)));
  background: var(--color-primary-soft);
  color: var(--color-primary);
}

.vbtn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-height: 32px;
  padding: 0 13px;
  border: 1px solid transparent;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--color-text-secondary);
  cursor: pointer;
  font: inherit;
  font-size: 12.5px;
}

.vbtn:hover { background: var(--color-surface-hover); color: var(--color-text); }
.vbtn.on {
  border-color: color-mix(in srgb, var(--color-primary) 22%, var(--glass-border, var(--color-border)));
  background: var(--color-primary-soft);
  color: var(--color-primary);
  font-weight: 620;
}
.vbadge {
  padding: 0 6px;
  border-radius: 999px;
  background: var(--color-primary-soft);
  color: var(--color-text-secondary);
  font-size: 11px;
}
.vbtn.on .vbadge { color: var(--color-primary); }

.ov { flex: 1; min-height: 0; overflow-y: auto; }
.detail-card {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  margin-bottom: 0;
  overflow: hidden;
}
.detail-card .rows { flex: 1; min-height: 0; overflow-y: auto; }

.ledger-page :deep(.el-select__wrapper) {
  background: var(--el-fill-color-blank, var(--color-surface));
  box-shadow: 0 0 0 1px var(--glass-border, var(--color-border)) inset;
}
.ledger-page :deep(.el-select__wrapper.is-focused) {
  box-shadow: 0 0 0 1px var(--color-primary) inset;
}
.ledger-page :deep(.el-select__selection),
.ledger-page :deep(.el-select__selected-item),
.ledger-page :deep(.el-select__content),
.ledger-page :deep(.el-select__input) { color: var(--color-text); }
.ledger-page :deep(.el-select__placeholder) { color: var(--color-text-secondary); }
.ledger-page :deep(.el-select__placeholder.is-transparent) { color: var(--color-text-tertiary); }

.amt-wrap { position: relative; display: inline-flex; align-items: center; }
.amt-unit { position: absolute; right: 9px; color: var(--color-text-tertiary); font-size: 12px; pointer-events: none; }
.status { min-height: 16px; margin-bottom: 8px; color: var(--color-success); font-size: 12px; }
.status.err { color: var(--color-danger); }

.kpis { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 10px; margin-bottom: 10px; }
.kpi {
  display: flex;
  flex-direction: column;
  gap: 3px;
  padding: 10px 12px;
  border: 1px solid var(--glass-border, var(--color-border));
  border-radius: var(--radius-card);
  background: var(--color-surface);
  box-shadow: var(--shadow-sm);
  backdrop-filter: var(--glass-filter);
  -webkit-backdrop-filter: var(--glass-filter);
}
.kl { color: var(--color-text-tertiary); font-size: 11.5px; }
.kv { color: var(--color-text); font-size: 18px; font-weight: 700; font-variant-numeric: tabular-nums; }
.kv.exp { color: var(--color-danger); }
.kv.inc { color: var(--color-success); }

.card {
  margin-bottom: 12px;
  padding: 12px 14px;
  border: 1px solid var(--glass-border, var(--color-border));
  border-radius: var(--radius-card);
  background: var(--color-surface);
  box-shadow: var(--shadow-sm);
  backdrop-filter: var(--glass-filter);
  -webkit-backdrop-filter: var(--glass-filter);
}
.card h4 { margin: 0 0 8px; color: var(--color-text); font-size: 13px; }
.row { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; }
.row.form { margin-top: 10px; }
.q,
.amt,
.note {
  padding: 7px 9px;
  border: 1px solid var(--glass-border-strong, var(--color-border-strong));
  border-radius: var(--radius-sm);
  outline: 0;
  background: var(--el-fill-color-blank, var(--color-bg));
  color: var(--color-text);
  font: inherit;
}
.q { flex: 1; min-width: 180px; padding: 8px 11px; }
.q:focus,
.amt:focus,
.note:focus { border-color: var(--color-primary); box-shadow: 0 0 0 2px var(--color-primary-ring); }
.q::placeholder,
.amt::placeholder,
.note::placeholder { color: var(--color-text-tertiary); }

.seg { display: flex; gap: 4px; }
.chip,
.lchip {
  border: 1px solid transparent;
  border-radius: 999px;
  background: color-mix(in srgb, var(--color-text) 5%, transparent);
  color: var(--color-text-secondary);
  cursor: pointer;
  font: inherit;
  font-size: 12px;
  line-height: 1.4;
}
.chip { padding: 6px 12px; }
.chip:hover,
.lchip:hover { background: var(--color-surface-hover); color: var(--color-text); }
.chip.on,
.lchip.on {
  border-color: color-mix(in srgb, var(--color-primary) 36%, transparent);
  background: var(--color-primary-soft);
  color: var(--color-primary);
  font-weight: 620;
}
.lfilters { display: inline-flex; align-items: center; gap: 4px; }
.lchip { padding: 4px 11px; }
.amt { width: 90px; }
.sel-es { width: 124px; }
.note { flex: 1; min-width: 100px; }

.btn {
  min-height: 36px;
  padding: 0 14px;
  border: 1px solid transparent;
  border-radius: var(--radius-sm);
  cursor: pointer;
  font: inherit;
  font-size: 12.5px;
  font-weight: 600;
}
.btn.primary { background: var(--color-primary); color: var(--skin-on-primary, #fff); }
.btn.primary:hover:not(:disabled) { filter: brightness(1.05); }
.btn.primary:disabled { opacity: .5; cursor: default; }
.btn.ghost {
  border-color: var(--glass-border, var(--color-border));
  background: var(--color-surface);
  color: var(--color-text-secondary);
}
.btn.ghost:hover:not(:disabled) { background: var(--color-surface-hover); color: var(--color-text); }
.btn.ghost:disabled { opacity: .45; }

.grid2 { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
.grid2 .card { margin-bottom: 0; padding: 9px 11px; }
.grid2 .card h4 { margin-bottom: 5px; }
.ov [data-c] { max-height: 144px; overflow: hidden; }
.ov .scrollx { display: flex; }
.ov .donut-wrap { padding: 0; }

.dhead { display: flex; align-items: baseline; justify-content: space-between; gap: 10px; }
.cnt { color: var(--color-text-tertiary); font-size: 11.5px; }
.rows { display: flex; flex-direction: column; }
.rec {
  display: grid;
  grid-template-columns: 26px minmax(0, 1fr) auto 24px;
  align-items: center;
  gap: 9px;
  padding: 8px 2px;
  border-bottom: 1px solid color-mix(in srgb, var(--glass-border, var(--color-border)) 72%, transparent);
}
.ic {
  display: grid;
  width: 26px;
  height: 26px;
  place-items: center;
  border-radius: var(--radius-xs);
  font-size: 11px;
  font-weight: 700;
}
.ic-exp { background: var(--color-danger-soft); color: var(--color-danger); }
.ic-inc { background: var(--color-success-soft); color: var(--color-success); }
.ic-tr { background: var(--color-primary-soft); color: var(--color-primary); }
.mid { min-width: 0; }
.t1 { display: block; overflow: hidden; color: var(--color-text); font-size: 12.8px; text-overflow: ellipsis; white-space: nowrap; }
.t2 { display: block; margin-top: 2px; color: var(--color-text-tertiary); font-size: 11px; }
.amt-r,
.rec .amt { font-size: 13.5px; font-weight: 650; font-variant-numeric: tabular-nums; }
.rec .amt.exp { color: var(--color-danger); }
.rec .amt.inc { color: var(--color-success); }
.rec .amt.tr { color: var(--color-primary); }
.del {
  border: 0;
  background: transparent;
  color: var(--color-text-tertiary);
  cursor: pointer;
  font-size: 16px;
}
.del:hover { color: var(--color-danger); }
.empty { padding: 26px 0; color: var(--color-text-tertiary); text-align: center; }

.imp-mask {
  position: fixed;
  inset: 0;
  z-index: 8200;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 18px;
  background: rgba(0, 0, 0, 0.44);
}
.imp-panel {
  display: flex;
  width: min(760px, calc(100vw - 28px));
  max-height: 84vh;
  flex-direction: column;
  overflow: hidden;
  border: 1px solid var(--glass-border, var(--color-border));
  border-radius: var(--radius-lg);
  background: var(--skin-popover-veil, var(--color-bg-elevated));
  color: var(--color-text);
  box-shadow: var(--shadow-lg);
}
.imp-head {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 12px 14px;
  border-bottom: 1px solid var(--glass-border, var(--color-border));
}
.imp-sub { color: var(--color-text-tertiary); font-size: 12px; }
.imp-x {
  margin-left: auto;
  border: 0;
  background: transparent;
  color: var(--color-text-secondary);
  cursor: pointer;
  font-size: 20px;
  line-height: 1;
}
.imp-x:hover { color: var(--color-text); }
.imp-busy,
.imp-err { padding: 22px 16px; color: var(--color-text-secondary); font-size: 13px; }
.imp-err { color: var(--color-danger); }
.imp-map { margin-top: 12px; color: var(--color-text); }
.imp-map-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; margin: 8px 0 12px; }
.imp-map-grid label { display: flex; flex-direction: column; gap: 4px; color: var(--color-text-secondary); font-size: 12px; }
.imp-map-grid select,
.imp-type,
.imp-cat,
.imp-acc,
.ap-form input,
.ap-form textarea,
.ap-row select,
.ap-row input {
  width: 100%;
  box-sizing: border-box;
  padding: 6px 8px;
  border: 1px solid var(--glass-border-strong, var(--color-border-strong));
  border-radius: var(--radius-sm);
  outline: 0;
  background: var(--el-fill-color-blank, var(--color-bg));
  color: var(--color-text);
  font: inherit;
  font-size: 12.5px;
}
.imp-map-grid select:focus,
.imp-type:focus,
.imp-cat:focus,
.imp-acc:focus,
.ap-form input:focus,
.ap-form textarea:focus,
.ap-row select:focus,
.ap-row input:focus { border-color: var(--color-primary); }

.imp-body { flex: 1; min-height: 0; display: flex; flex-direction: column; overflow: hidden; }
.imp-thead,
.imp-row { display: grid; grid-template-columns: 84px 1fr 66px 74px 92px 92px 26px; gap: 8px; align-items: center; padding: 7px 14px; }
.imp-thead {
  border-bottom: 1px solid var(--glass-border, var(--color-border));
  color: var(--color-text-tertiary);
  font-size: 11.5px;
}
.imp-rows { flex: 1; min-height: 0; overflow-y: auto; }
.imp-row {
  border-bottom: 1px solid color-mix(in srgb, var(--glass-border, var(--color-border)) 72%, transparent);
  font-size: 12.5px;
}
.imp-day { color: var(--color-text-secondary); font-variant-numeric: tabular-nums; }
.imp-note { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.imp-amt { text-align: right; font-variant-numeric: tabular-nums; }
.imp-del {
  border: 0;
  background: transparent;
  color: var(--color-text-tertiary);
  cursor: pointer;
  font-size: 16px;
}
.imp-del:hover { color: var(--color-danger); }
.imp-foot {
  display: flex;
  justify-content: flex-end;
  gap: 10px;
  padding: 12px 14px;
  border-top: 1px solid var(--glass-border, var(--color-border));
}

.ap-panel { width: min(520px, calc(100vw - 28px)); }
.ap-body { padding: 14px; }
.ap-form { display: flex; flex-direction: column; gap: 10px; }
.ap-form label { display: flex; flex-direction: column; gap: 4px; color: var(--color-text-secondary); font-size: 12px; }
.ap-form textarea { min-height: 72px; resize: vertical; font-family: ui-monospace, Consolas, monospace; }
.ap-tip { color: var(--color-text-tertiary); font-size: 11.5px; line-height: 1.5; }
.ap-guide {
  padding: 9px 11px;
  border: 1px solid var(--glass-border, var(--color-border));
  border-radius: var(--radius-sm);
  background: color-mix(in srgb, var(--color-text) 3%, transparent);
}
.ap-guide-h { margin-bottom: 5px; color: var(--color-text); font-size: 12px; font-weight: 650; }
.ap-guide-h a { color: var(--color-primary); text-decoration: none; }
.ap-guide-h a:hover { text-decoration: underline; }
.ap-guide ol { display: flex; flex-direction: column; gap: 4px; margin: 0; padding-left: 18px; }
.ap-guide li { color: var(--color-text-secondary); font-size: 11.5px; line-height: 1.55; }
.ap-guide li b { color: var(--color-text); font-weight: 620; }
.ap-run { display: flex; flex-direction: column; gap: 12px; }
.ap-row { display: flex; align-items: center; gap: 10px; color: var(--color-text); font-size: 12.5px; }
.ap-row span { width: 64px; flex: none; color: var(--color-text-secondary); }
.ap-row select,
.ap-row input { flex: 1; min-width: 0; padding: 6px 8px; }
.ap-actions { display: flex; justify-content: flex-end; gap: 10px; margin-top: 6px; }
.ap-msg { margin-top: 12px; color: var(--color-success); font-size: 12.5px; }
.ap-msg.err { color: var(--color-danger); }

@media (max-width: 760px) {
  .ledger-page { padding: 10px; }
  .imp-mask { padding: 10px; }
  .imp-thead,
  .imp-row { grid-template-columns: 64px 1fr 60px 66px 80px 80px 24px; }
  .kpis { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .grid2 { grid-template-columns: 1fr; }
  .dhead { flex-wrap: wrap; }
}
</style>

<!-- 图表内部注入的类不是 scoped 命中的节点，这里用 .ledger-page 前缀收进本组件命名空间 -->
<style>
.ledger-page svg.chart-w { width: 100%; height: 118px; max-height: none; display: block; }
.ledger-page .ax { font-size: 9.5px; fill: var(--color-text-tertiary); text-anchor: middle; }
.ledger-page .ax-y { fill: var(--color-text-tertiary); text-anchor: start; }
.ledger-page .gl { stroke: color-mix(in srgb, var(--color-border) 72%, transparent); stroke-width: 1; }
.ledger-page .ax-line { stroke: var(--color-border-strong); stroke-width: 1; }
.ledger-page .chart-empty { padding: 18px 0; color: var(--color-text-tertiary); font-size: 12px; text-align: center; }
.ledger-page .scrollx { overflow-x: auto; } .ledger-page .scrollx svg { min-width: 320px; }
.ledger-page .hint { margin-top: 6px; color: var(--color-text-tertiary); font-size: 11px; }
.ledger-page .donut-wrap { display: flex; gap: 12px; align-items: center; flex-wrap: wrap; }
.ledger-page .donut { width: 124px; height: 124px; flex: none; }
.ledger-page .donut .dt { font-size: 9.5px; fill: var(--color-text-tertiary); text-anchor: middle; }
.ledger-page .donut .dv { font-size: 16px; font-weight: 700; fill: var(--color-text); text-anchor: middle; }
.ledger-page .legend { flex: 1; min-width: 0; }
.ledger-page .lg { display: grid; grid-template-columns: 8px minmax(0,1fr) auto 44px; align-items: center; gap: 7px; padding: 3px 0; font-size: 12px; }
.ledger-page .lg i { width: 8px; height: 8px; border-radius: 50%; }
.ledger-page .lg .ln { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ledger-page .lg .lv { margin-left: 6px; color: var(--color-text); font-variant-numeric: tabular-nums; }
.ledger-page .lg .lp { width: 48px; color: var(--color-text-tertiary); text-align: right; font-variant-numeric: tabular-nums; }
.ledger-page .hb-list { display: flex; flex-direction: column; gap: 8px; }
.ledger-page .hb { display: grid; grid-template-columns: 84px 1fr 68px; gap: 8px; align-items: center; font-size: 12px; }
.ledger-page .hb .hn { overflow: hidden; color: var(--color-text-secondary); text-overflow: ellipsis; white-space: nowrap; }
.ledger-page .hb .ht { height: 8px; overflow: hidden; border-radius: 5px; background: color-mix(in srgb, var(--color-text) 7%, transparent); }
.ledger-page .hb .ht i { display: block; height: 100%; border-radius: 5px; }
.ledger-page .hb .hv { color: var(--color-text); text-align: right; font-variant-numeric: tabular-nums; }
.ledger-page .hb .hv.neg { color: var(--color-danger); }
</style>
