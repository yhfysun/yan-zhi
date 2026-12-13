<template>
  <div class="sentiment-page">
    <header class="sentiment-header">
      <div>
        <h2>舆情分析</h2>
        <p class="sentiment-sub">资讯情感分类 · 企业舆情档案 · 上市公司 K 线联动</p>
      </div>
      <div class="sentiment-actions">
        <el-button @click="$router.push('/news')">资讯流</el-button>
        <el-button type="primary" :loading="ingesting" @click="runIngest">采集舆情</el-button>
        <el-button @click="showAdd = true">添加企业</el-button>
      </div>
    </header>

    <div class="sentiment-body">
      <!-- 左：企业列表 -->
      <aside class="sentiment-sidebar">
        <div class="sentiment-panel-title">企业档案</div>
        <div class="sentiment-company-list">
          <div
            v-for="c in companies" :key="c.id"
            class="sentiment-company-item" :class="{ active: c.id === activeCompanyId }"
            @click="selectCompany(c)"
          >
            <div class="sentiment-company-name">
              {{ c.name }}
              <el-tag v-if="c.is_listed" size="small" type="success" effect="plain">{{ c.stock_name || c.stock_code }}</el-tag>
            </div>
            <div class="sentiment-company-counts">
              <span class="cnt-pos">+{{ c.counts.positive }}</span>
              <span class="cnt-neu">·{{ c.counts.neutral }}</span>
              <span class="cnt-neg">-{{ c.counts.negative }}</span>
            </div>
          </div>
          <div v-if="!companies.length" class="sentiment-empty">暂无企业，点击右上角"添加企业"或"采集舆情"自动抽取。</div>
        </div>
      </aside>

      <!-- 右：舆情流 + 趋势 + K 线 -->
      <main class="sentiment-main">
        <div class="sentiment-summary-bar">
          <el-radio-group v-model="filterSentiment" size="small" @change="reloadRecords">
            <el-radio-button value="">全部</el-radio-button>
            <el-radio-button value="positive">积极</el-radio-button>
            <el-radio-button value="neutral">中性</el-radio-button>
            <el-radio-button value="negative">消极</el-radio-button>
          </el-radio-group>
          <div class="sentiment-summary-counts">
            <span>积极 {{ counts.positive }}</span>
            <span>中性 {{ counts.neutral }}</span>
            <span>消极 {{ counts.negative }}</span>
          </div>
        </div>

        <div v-if="trend.length" class="sentiment-trend">
          <div class="sentiment-panel-title">情绪趋势（近 30 天）</div>
          <div class="sentiment-trend-bars">
            <div v-for="point in trend" :key="point.date" class="sentiment-trend-col" :title="`${point.date}：积极${point.positive} 中性${point.neutral} 消极${point.negative}`">
              <div class="bar bar-pos" :style="{ height: barHeight(point.positive) }"></div>
              <div class="bar bar-neu" :style="{ height: barHeight(point.neutral) }"></div>
              <div class="bar bar-neg" :style="{ height: barHeight(point.negative) }"></div>
            </div>
          </div>
        </div>

        <div v-show="activeCompany?.is_listed" class="sentiment-kline-card">
          <div class="sentiment-panel-title">
            {{ activeCompany?.name }} K 线快照（已落库）
            <el-button size="small" link @click="activeCompany && syncKlineFor(activeCompany)">同步最新</el-button>
          </div>
          <div ref="klineChartEl" class="sentiment-kline-chart"></div>
          <div class="sentiment-kline-range">
            {{ klineRangeText }}（{{ isTouch ? '拖动平移 / 双指缩放查看详情' : '滚轮缩放 / 拖拽平移 / 悬停十字光标查看详情' }}）
          </div>
        </div>

        <div class="sentiment-news-list">
          <div v-for="item in records" :key="item.id" class="sentiment-news-item">
            <div class="sentiment-news-head">
              <el-tag :type="sentimentTagType(item.sentiment)" size="small" effect="light">{{ sentimentLabel(item.sentiment) }}</el-tag>
              <a :href="item.url" target="_blank" rel="noopener" class="sentiment-news-title">{{ item.title }}</a>
            </div>
            <div class="sentiment-news-meta">
              {{ item.source }} · {{ formatTime(item.published_at) }}
              <template v-if="item.companies.length"> · {{ item.companies.join('、') }}</template>
            </div>
          </div>
          <div v-if="!records.length" class="sentiment-empty">暂无舆情记录，点击"采集舆情"开始。</div>
        </div>
      </main>
    </div>

    <el-dialog v-model="showAdd" title="添加企业" :width="dialogWidth">
      <el-form label-width="90px">
        <el-form-item label="企业名称"><el-input v-model="addForm.name" placeholder="如：贵州茅台" /></el-form-item>
        <el-form-item label="股票代码"><el-input v-model="addForm.stockCode" placeholder="可选，如 sh600519 / hk00700 / usAAPL" /></el-form-item>
        <el-form-item label="别名"><el-input v-model="addForm.aliases" placeholder="逗号分隔，可选，如：茅台,五粮液之外的词" /></el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="showAdd = false">取消</el-button>
        <el-button type="primary" :loading="adding" @click="submitAdd">保存</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { ElMessage } from 'element-plus';
import { init, dispose, type Chart } from 'klinecharts';
import { api } from '../api/client';

interface SentimentLabelT { sentiment: string; score: number; method: string; }
interface Company {
  id: string; name: string; aliases: string[];
  stock_code: string | null; stock_name: string | null;
  is_listed: boolean; counts: Record<string, number>;
}
interface NewsRecord extends SentimentLabelT {
  id: string; url: string; title: string; summary: string; source: string;
  published_at: number; companies: string[];
}
interface KlineBar { date: string; open: number; high: number; low: number; close: number; volume: number; }
interface TrendPoint { date: string; positive: number; neutral: number; negative: number; }

const companies = ref<Company[]>([]);
const records = ref<NewsRecord[]>([]);
const counts = ref<Record<string, number>>({ positive: 0, neutral: 0, negative: 0 });
const trend = ref<TrendPoint[]>([]);
const kline = ref<KlineBar[]>([]);
const activeCompanyId = ref('');
const filterSentiment = ref('');
const ingesting = ref(false);
const adding = ref(false);
const showAdd = ref(false);
const addForm = ref({ name: '', stockCode: '', aliases: '' });

const activeCompany = computed(() => companies.value.find((c) => c.id === activeCompanyId.value) || null);

// 移动端弹窗太宽会顶满屏幕边框，收窄到视口内
const dialogWidth = computed(() => (window.innerWidth <= 768 ? '92vw' : '420px'));

// 触屏设备：K 线提示文案换成手势说法
const isTouch = typeof window !== 'undefined'
  && (window.matchMedia?.('(pointer: coarse)').matches || 'ontouchstart' in window);

// ---------- klinecharts 专业 K 线（v10：数据经 dataLoader 提供） ----------
const klineChartEl = ref<HTMLDivElement | null>(null);
let chart: Chart | null = null;
let chartBoundEl: HTMLDivElement | null = null;
const klineBars: KlineBar[] = [];

/** A 股配色：红涨绿跌。 */
function ensureChart(): Chart | null {
  const el = klineChartEl.value;
  if (!el) return null;
  if (chart && chartBoundEl === el) return chart;
  if (chart && chartBoundEl !== el) { dispose(chartBoundEl!); chart = null; }
  chart = init(el, {
    styles: {
      candle: {
        bar: {
          upColor: '#f56c6c', downColor: '#67c23a',
          upBorderColor: '#f56c6c', downBorderColor: '#67c23a',
          upWickColor: '#f56c6c', downWickColor: '#67c23a',
        },
      },
      indicator: { bars: [{ upColor: '#f56c6c', downColor: '#67c23a', noChangeColor: '#888888' }] },
    },
  });
  chartBoundEl = el;
  chart?.setDataLoader({
    getBars: ({ callback }) => {
      callback(klineBars.map((b) => ({
        timestamp: new Date(`${b.date}T00:00:00+08:00`).getTime(),
        open: b.open, high: b.high, low: b.low, close: b.close, volume: b.volume,
      })));
    },
  });
  chart?.createIndicator({ name: 'MA', calcParams: [5, 10, 20] }, true);
  const volId = chart?.createIndicator('VOL');
  if (volId && chart) chart.setPaneOptions({ id: volId, height: 80 });
  return chart;
}

function destroyChart() {
  if (chart && chartBoundEl) dispose(chartBoundEl);
  chart = null;
  chartBoundEl = null;
}

watch(kline, async () => {
  await nextTick();
  const c = ensureChart();
  if (!c) return;
  klineBars.splice(0, klineBars.length, ...kline.value);
  c.resetData();
});

onBeforeUnmount(destroyChart);

const klineRangeText = computed(() =>
  kline.value.length ? `${kline.value[0].date} ~ ${kline.value[kline.value.length - 1].date}（${kline.value.length} 根）` : '暂无数据');

const maxTrend = computed(() => Math.max(1, ...trend.value.map((p) => p.positive + p.neutral + p.negative)));
const barHeight = (n: number) => `${(n / maxTrend.value) * 100}%`;

function sentimentLabel(s: string) {
  return s === 'positive' ? '积极' : s === 'negative' ? '消极' : '中性';
}
function sentimentTagType(s: string) {
  return s === 'positive' ? 'success' : s === 'negative' ? 'danger' : 'info';
}
function formatTime(ts: number) {
  return new Date(ts).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
}

type ApiResult<T> = { data: T } | { error: string; status?: number };
function dataOrThrow<T>(result: ApiResult<T>): T {
  if ('error' in result) throw new Error(result.error);
  return result.data;
}

async function loadCompanies() {
  companies.value = dataOrThrow(await api.get<Company[]>('/sentiment/companies'));
  if (!activeCompanyId.value && companies.value.length) activeCompanyId.value = companies.value[0].id;
}

async function loadCountsAndTrend() {
  const cid = activeCompanyId.value || undefined;
  const query = cid ? `?companyId=${encodeURIComponent(cid)}` : '';
  const result = dataOrThrow(await api.get<{ trend: TrendPoint[]; counts: Record<string, number> }>(`/sentiment/trend${query}`));
  trend.value = result?.trend || [];
  counts.value = result?.counts || { positive: 0, neutral: 0, negative: 0 };
}

async function reloadRecords() {
  const params = new URLSearchParams();
  if (activeCompanyId.value) params.set('companyId', activeCompanyId.value);
  if (filterSentiment.value) params.set('sentiment', filterSentiment.value);
  const result = dataOrThrow(await api.get<NewsRecord[]>(`/sentiment/news?${params.toString()}`));
  records.value = result || [];
}

async function loadKline() {
  if (!activeCompany.value?.is_listed) { kline.value = []; return; }
  const result = dataOrThrow(await api.get<KlineBar[]>(`/sentiment/kline?companyId=${encodeURIComponent(activeCompanyId.value)}`));
  kline.value = result || [];
}

async function selectCompany(c: Company) {
  activeCompanyId.value = c.id;
  await Promise.all([reloadRecords(), loadCountsAndTrend(), loadKline()]);
}

async function runIngest() {
  ingesting.value = true;
  try {
    const s = dataOrThrow(await api.post('/sentiment/ingest'));
    ElMessage.success(`采集完成：新增 ${s.newNews} 条，关联 ${s.records} 条企业舆情，同步 ${s.klineSynced} 家 K 线`);
    await Promise.all([loadCompanies(), reloadRecords(), loadCountsAndTrend(), loadKline()]);
  } catch (error: any) {
    ElMessage.error(error?.message || '采集失败');
  } finally {
    ingesting.value = false;
  }
}

async function syncKlineFor(c: Company) {
  try {
    const result = dataOrThrow(await api.post(`/sentiment/companies/${c.id}/kline/sync`));
    ElMessage.success(`已同步 ${result.synced} 根 K 线`);
    await loadKline();
  } catch (error: any) {
    ElMessage.error(error?.message || '同步失败');
  }
}

async function submitAdd() {
  if (!addForm.value.name.trim()) { ElMessage.warning('请填写企业名称'); return; }
  adding.value = true;
  try {
    const company = dataOrThrow(await api.post<Company>('/sentiment/companies', {
      name: addForm.value.name.trim(),
      stockCode: addForm.value.stockCode.trim() || undefined,
      aliases: addForm.value.aliases.split(/[,，]/).map((s) => s.trim()).filter(Boolean),
    }));
    ElMessage.success(`企业「${company.name}」已添加`);
    showAdd.value = false;
    addForm.value = { name: '', stockCode: '', aliases: '' };
    await loadCompanies();
    await selectCompany(company);
  } catch (error: any) {
    ElMessage.error(error?.message || '添加失败');
  } finally {
    adding.value = false;
  }
}

onMounted(async () => {
  await loadCompanies();
  await Promise.all([reloadRecords(), loadCountsAndTrend(), loadKline()]);
});
</script>

<style scoped>
.sentiment-page { display: flex; flex-direction: column; height: 100%; min-height: 0; }
.sentiment-header { display: flex; align-items: center; justify-content: space-between; padding: 16px 20px 8px; }
.sentiment-header h2 { margin: 0; font-size: 20px; }
.sentiment-sub { margin: 4px 0 0; color: var(--text-secondary, #888); font-size: 13px; }
.sentiment-body { display: flex; flex: 1; min-height: 0; gap: 12px; padding: 8px 20px 20px; }
.sentiment-sidebar { width: 220px; flex-shrink: 0; border-right: 1px solid var(--border-color, #e5e5e5); padding-right: 12px; overflow-y: auto; }
.sentiment-main { flex: 1; min-width: 0; overflow-y: auto; display: flex; flex-direction: column; gap: 14px; }
.sentiment-panel-title { font-size: 14px; font-weight: 600; margin-bottom: 8px; }
.sentiment-company-list { display: flex; flex-direction: column; gap: 6px; }
.sentiment-company-item { padding: 8px 10px; border-radius: 8px; cursor: pointer; border: 1px solid transparent; }
.sentiment-company-item:hover { background: var(--hover-bg, #f5f5f5); }
.sentiment-company-item.active { background: var(--el-color-primary-light-9, #ecf5ff); border-color: var(--el-color-primary-light-7, #d9ecff); }
.sentiment-company-name { font-size: 14px; font-weight: 500; display: flex; align-items: center; gap: 6px; }
.sentiment-company-counts { font-size: 12px; margin-top: 2px; color: var(--text-secondary, #888); }
.cnt-pos { color: var(--el-color-success, #67c23a); }
.cnt-neg { color: var(--el-color-danger, #f56c6c); }
.sentiment-empty { color: var(--text-secondary, #999); font-size: 13px; padding: 16px 0; text-align: center; }
.sentiment-summary-bar { display: flex; align-items: center; justify-content: space-between; }
.sentiment-summary-counts { font-size: 13px; color: var(--text-secondary, #888); display: flex; gap: 12px; }
.sentiment-trend-bars { display: flex; align-items: flex-end; gap: 3px; height: 90px; }
.sentiment-trend-col { display: flex; flex-direction: column; justify-content: flex-end; flex: 1; height: 100%; gap: 1px; }
.bar { border-radius: 1px; min-height: 1px; }
.bar-pos { background: var(--el-color-success-light-5, #b3e19d); }
.bar-neu { background: var(--el-info-color-light-5, #c8c9cc); }
.bar-neg { background: var(--el-color-danger-light-5, #fab6b6); }
.sentiment-kline-card { border: 1px solid var(--border-color, #e5e5e5); border-radius: 10px; padding: 12px; }
.sentiment-kline-chart { width: 100%; height: 360px; }
.sentiment-kline-range { font-size: 12px; color: var(--text-secondary, #999); margin-top: 6px; }
.sentiment-news-list { display: flex; flex-direction: column; gap: 10px; }
.sentiment-news-item { padding: 10px 12px; border: 1px solid var(--border-color, #eee); border-radius: 10px; }
.sentiment-news-head { display: flex; align-items: center; gap: 8px; }
.sentiment-news-title { color: inherit; text-decoration: none; font-size: 14px; font-weight: 500; }
.sentiment-news-title:hover { color: var(--el-color-primary, #409eff); }
.sentiment-news-meta { font-size: 12px; color: var(--text-secondary, #999); margin-top: 4px; }

/* ===== 移动端适配（≤768px）：企业档案改横向滑动 chips，头部按钮换行，留白收紧 ===== */
@media (max-width: 768px) {
  .sentiment-header {
    flex-direction: column;
    align-items: stretch;
    gap: 10px;
    padding: 12px 14px 6px;
  }
  .sentiment-header h2 { font-size: 17px; }
  .sentiment-sub { font-size: 12px; }
  .sentiment-actions { display: flex; gap: 8px; }
  .sentiment-actions .el-button { flex: 1; margin: 0; padding: 0 8px; }

  .sentiment-body { flex-direction: column; padding: 6px 14px 16px; gap: 10px; }

  /* 企业档案：竖列表 → 横向滑动的紧凑 chips，选中态高亮，占一行高度；
     吸顶跟随滚动，长列表浏览舆情时随时可切换企业 */
  .sentiment-sidebar {
    width: 100%;
    border-right: none;
    padding-right: 0;
    overflow: visible;
    position: sticky;
    top: 0;
    z-index: 5;
    background: var(--bg-color, var(--el-bg-color, #fff));
    margin: -2px -2px 0;
    padding: 2px;
  }
  .sentiment-panel-title { font-size: 13px; margin-bottom: 6px; }
  .sentiment-company-list {
    flex-direction: row;
    overflow-x: auto;
    -webkit-overflow-scrolling: touch;
    scroll-snap-type: x proximity;
    gap: 8px;
    padding-bottom: 4px;
  }
  .sentiment-company-item {
    flex: 0 0 auto;
    scroll-snap-align: start;
    padding: 6px 12px;
    border: 1px solid var(--border-color, #e5e5e5);
    border-radius: 999px;
    min-width: 84px;
    text-align: center;
  }
  .sentiment-company-item.active {
    background: var(--el-color-primary-light-9, #ecf5ff);
    border-color: var(--el-color-primary-light-7, #d9ecff);
  }
  .sentiment-company-name { justify-content: center; font-size: 13px; }
  .sentiment-company-counts { justify-content: center; gap: 6px; }
  .sentiment-company-counts span { margin: 0; }
  .sentiment-empty { padding: 10px 0; text-align: left; }

  /* 主区：筛选条允许换行，计数收紧 */
  .sentiment-summary-bar { flex-wrap: wrap; gap: 8px; }
  .sentiment-summary-counts { gap: 8px; font-size: 12px; flex-wrap: wrap; }
  .sentiment-trend-bars { height: 64px; }
  .sentiment-trend-col { gap: 1px; }
  .bar { border-radius: 1px; }

  /* K 线卡片：高度压到适合手机竖屏，卡片留白收紧 */
  .sentiment-kline-card { padding: 10px; }
  .sentiment-kline-chart { height: 260px; }
  .sentiment-kline-range { margin-top: 4px; }

  .sentiment-news-item { padding: 10px; }
  .sentiment-news-head { align-items: flex-start; }
  .sentiment-news-title { font-size: 13.5px; line-height: 1.45; word-break: break-word; }
  .sentiment-news-list { gap: 8px; }

  /* 触屏底部安全区：避免内容被手势条/底部导航遮住 */
  .sentiment-body { padding-bottom: calc(16px + env(safe-area-inset-bottom, 0px)); }
}

/* 超窄屏（≤420px）：头部动作按钮收紧为紧凑小按钮，副标题隐藏省高度 */
@media (max-width: 420px) {
  .sentiment-header h2 { font-size: 16px; }
  .sentiment-sub { display: none; }
  .sentiment-actions .el-button { font-size: 12px; padding: 0 6px; }
}
</style>
