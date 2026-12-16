<template>
  <div class="sentiment-page">
    <header class="sentiment-header">
      <div class="sentiment-heading">
        <h2>舆情分析</h2>
        <span class="sentiment-sub">资讯情感 · 企业档案 · K 线联动</span>
      </div>
      <div class="sentiment-actions">
        <el-button size="small" @click="$router.push('/news')">资讯流</el-button>
        <el-button size="small" type="primary" :loading="ingesting" @click="runIngest">采集舆情</el-button>
        <el-button size="small" @click="showAdd = true">添加企业</el-button>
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
        <el-tabs v-model="activeTab" class="sentiment-tabs">
          <el-tab-pane label="资讯列表" name="list">
            <div class="sentiment-list-pane">
              <div class="sentiment-summary-bar">
                <div class="sentiment-filter">
                  <span class="sentiment-filter-label">情绪</span>
                  <el-radio-group v-model="filterSentiment" size="small" @change="reloadRecords">
                    <el-radio-button value="">全部</el-radio-button>
                    <el-radio-button value="positive">积极</el-radio-button>
                    <el-radio-button value="neutral">中性</el-radio-button>
                    <el-radio-button value="negative">消极</el-radio-button>
                  </el-radio-group>
                </div>
                <div class="sentiment-summary-counts">
                  <span>积极 <b class="cnt-pos">{{ counts.positive || 0 }}</b></span>
                  <span>中性 <b>{{ counts.neutral || 0 }}</b></span>
                  <span>消极 <b class="cnt-neg">{{ counts.negative || 0 }}</b></span>
                </div>
              </div>

              <div class="sentiment-news-list">
                <article v-for="item in records" :key="item.id" class="sentiment-news-item">
                  <div class="sentiment-news-head">
                    <el-tag :type="sentimentTagType(item.sentiment)" size="small" effect="light">{{ sentimentLabel(item.sentiment) }}</el-tag>
                    <a :href="item.url" class="sentiment-news-title" @click.prevent="openArticle(item)">{{ item.title }}</a>
                    <span class="sentiment-saved">已入库</span>
                  </div>
                  <p v-if="item.summary" class="sentiment-news-summary">{{ item.summary }}</p>
                  <div class="sentiment-news-meta">
                    {{ item.source }} · {{ formatTime(item.published_at) }}
                    <template v-if="item.companies.length"> · {{ item.companies.join('、') }}</template>
                  </div>
                </article>
                <div v-if="!records.length" class="sentiment-empty">暂无舆情记录，点击"采集舆情"开始。</div>
              </div>
            </div>
          </el-tab-pane>

          <el-tab-pane label="数据图表" name="charts" lazy>
            <div class="sentiment-charts-pane">
              <section class="sentiment-chart-card">
                <div class="sentiment-panel-title">
                  情绪趋势（近 30 天）
                  <span class="sentiment-chart-tip">悬停查看每日明细 · 滚轮 / 拖拽缩放</span>
                </div>
                <div ref="trendChartEl" class="sentiment-chart sentiment-chart-trend"></div>
                <div v-if="!trend.length" class="sentiment-chart-empty">暂无趋势数据，先点「采集舆情」</div>
              </section>

              <div class="sentiment-chart-grid">
                <section class="sentiment-chart-card">
                  <div class="sentiment-panel-title">情绪占比</div>
                  <div ref="distChartEl" class="sentiment-chart sentiment-chart-pie"></div>
                </section>
                <section class="sentiment-chart-card">
                  <div class="sentiment-panel-title">积极倾向走势</div>
                  <div ref="rateChartEl" class="sentiment-chart sentiment-chart-rate"></div>
                </section>
              </div>

              <section v-if="activeCompany?.is_listed" class="sentiment-kline-card">
                <div class="sentiment-panel-title">
                  {{ activeCompany?.name }} K 线快照（已落库）
                  <el-button size="small" link @click="activeCompany && syncKlineFor(activeCompany)">同步最新</el-button>
                </div>
                <div ref="klineChartEl" class="sentiment-kline-chart"></div>
                <div class="sentiment-kline-range">
                  {{ klineRangeText }}（{{ isTouch ? '拖动平移 / 双指缩放查看详情' : '滚轮缩放 / 拖拽平移 / 悬停十字光标查看详情' }}）
                </div>
              </section>
            </div>
          </el-tab-pane>
        </el-tabs>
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

    <!-- 应用内正文阅读：复用资讯流的阅读器与正文提取，覆盖层停留在舆情页，
         不再借道聊天预览窗（旧路径会把用户拽进无关的办公会话） -->
    <Teleport to="body">
      <section
        v-if="readerItem"
        class="sentiment-reader-overlay"
        role="dialog"
        :aria-label="`阅读：${readerItem.title}`"
      >
        <NewsArticleReader
          :item="readerItem"
          :article="article"
          :loading="articleLoading"
          :error="articleError"
          @close="closeReader"
          @retry="readerItem && openReader(readerItem, true)"
        />
      </section>
    </Teleport>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { ElMessage } from 'element-plus';
import { init, dispose, type Chart } from 'klinecharts';
import { use, init as initEChart, dispose as disposeEChart, type EChartsType } from 'echarts/core';
import type { EChartsOption } from 'echarts';
import { BarChart, LineChart, PieChart } from 'echarts/charts';
import {
  DataZoomComponent, GraphicComponent, GridComponent,
  LegendComponent, MarkLineComponent, TooltipComponent,
} from 'echarts/components';
import { CanvasRenderer } from 'echarts/renderers';
import { api } from '../api/client';
import NewsArticleReader from '../components/news/NewsArticleReader.vue';
import type { NewsArticle, NewsItem } from '@yan-zhi/shared';
import {
  buildSentimentDistributionOption,
  buildSentimentRateOption,
  buildSentimentTrendOption,
  type SentimentCounts,
  type SentimentTrendPoint,
} from './sentiment-chart-options';

use([
  BarChart, LineChart, PieChart, GridComponent, TooltipComponent,
  LegendComponent, DataZoomComponent, GraphicComponent, MarkLineComponent, CanvasRenderer,
]);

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
type TrendPoint = SentimentTrendPoint;

const companies = ref<Company[]>([]);
const records = ref<NewsRecord[]>([]);
const counts = ref<SentimentCounts>({ positive: 0, neutral: 0, negative: 0 });
const trend = ref<TrendPoint[]>([]);
const kline = ref<KlineBar[]>([]);
const activeCompanyId = ref('');
const filterSentiment = ref('');
const activeTab = ref<'list' | 'charts'>('list');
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

async function updateKline() {
  await nextTick();
  const c = ensureChart();
  if (!c) return;
  klineBars.splice(0, klineBars.length, ...kline.value);
  c.resetData();
}

watch(kline, () => { void updateKline(); });

// ---------- ECharts 三图：只在「数据图表」tab 渲染（lazy pane 首次切到才有 DOM） ----------
const trendChartEl = ref<HTMLDivElement | null>(null);
const distChartEl = ref<HTMLDivElement | null>(null);
const rateChartEl = ref<HTMLDivElement | null>(null);
interface ChartSlot { el: HTMLDivElement | null; inst: EChartsType | null; }
const trendSlot: ChartSlot = { el: null, inst: null };
const distSlot: ChartSlot = { el: null, inst: null };
const rateSlot: ChartSlot = { el: null, inst: null };
let chartObserver: ResizeObserver | null = null;

/** 项目深色主题由 data-theme 属性驱动；echarts 是 canvas，读不到 CSS 变量，这里显式给一套色。 */
function isDarkTheme(): boolean {
  return document.documentElement.getAttribute('data-theme') === 'dark';
}

function ensureEChart(slot: ChartSlot, el: HTMLDivElement | null): EChartsType | null {
  if (!el) return null;
  if (slot.inst && slot.el === el) return slot.inst;
  if (slot.inst && slot.el !== el) { disposeEChart(slot.inst); slot.inst = null; }
  slot.inst = initEChart(el);
  slot.el = el;
  return slot.inst;
}

function renderCharts() {
  if (activeTab.value !== 'charts') return;
  void nextTick(() => {
    const dark = isDarkTheme();
    const configs: Array<[ChartSlot, HTMLDivElement | null, EChartsOption]> = [
      [trendSlot, trendChartEl.value, buildSentimentTrendOption(trend.value, dark)],
      [distSlot, distChartEl.value, buildSentimentDistributionOption(counts.value, dark)],
      [rateSlot, rateChartEl.value, buildSentimentRateOption(trend.value, dark)],
    ];
    for (const [slot, el, option] of configs) {
      const c = ensureEChart(slot, el);
      c?.setOption(option, { notMerge: true });
    }
    if (!chartObserver && typeof ResizeObserver !== 'undefined') {
      chartObserver = new ResizeObserver(() => {
        trendSlot.inst?.resize(); distSlot.inst?.resize(); rateSlot.inst?.resize();
      });
      for (const el of [trendChartEl.value, distChartEl.value, rateChartEl.value]) {
        if (el) chartObserver.observe(el);
      }
    }
    void updateKline();
  });
}

function destroyCharts() {
  chartObserver?.disconnect();
  chartObserver = null;
  for (const slot of [trendSlot, distSlot, rateSlot]) {
    if (slot.inst) { disposeEChart(slot.inst); slot.inst = null; }
    slot.el = null;
  }
}

watch([activeTab, trend, counts], renderCharts);
onBeforeUnmount(() => { destroyCharts(); destroyChart(); });

const klineRangeText = computed(() =>
  kline.value.length ? `${kline.value[0].date} ~ ${kline.value[kline.value.length - 1].date}（${kline.value.length} 根）` : '暂无数据');

/**
 * 文章点击：应用内正文阅读（复用资讯流同一条 /news/article 提取链路 + NewsArticleReader）。
 * ★ 2026-12-15 改版：不再走 chatStore.openBrowserUrl（聊天预览窗入口）——
 *   那条路在舆情页会把整个视图拽进当前办公会话（用户实报「点新闻跳到查邮箱的会话」）。
 * 保留 <a href> 供右键复制网址，click.prevent 拦掉默认外跳。
 */
const readerItem = ref<NewsItem | null>(null);
const article = ref<NewsArticle | null>(null);
const articleLoading = ref(false);
const articleError = ref('');
const articleCache = new Map<string, NewsArticle>();
let articleRequestId = 0;

function openArticle(item: NewsRecord) {
  const url = /^https?:\/\//i.test(item.url) ? item.url : `https://${item.url}`;
  readerItem.value = {
    id: item.id, title: item.title, summary: item.summary, source: item.source,
    category: 'finance', categoryLabel: '舆情',
    publishedAt: item.published_at, url,
  };
  void openReader(readerItem.value);
}

async function openReader(item: NewsItem, force = false) {
  const requestId = ++articleRequestId;
  if (!force && articleCache.has(item.url)) {
    article.value = articleCache.get(item.url)!;
    articleError.value = '';
    articleLoading.value = false;
    return;
  }
  article.value = null;
  articleError.value = '';
  articleLoading.value = true;
  try {
    const result = await api.get<NewsArticle>(
      `/news/article?url=${encodeURIComponent(item.url)}${force ? '&refresh=1' : ''}`,
    );
    if (requestId !== articleRequestId) return;
    const next = dataOrThrow(result as ApiResult<NewsArticle>);
    articleCache.set(item.url, next);
    article.value = next;
  } catch (error) {
    if (requestId !== articleRequestId) return;
    articleError.value = error instanceof Error ? error.message : '正文加载失败';
  } finally {
    if (requestId === articleRequestId) articleLoading.value = false;
  }
}

function closeReader() {
  articleRequestId++;
  readerItem.value = null;
  article.value = null;
  articleError.value = '';
  articleLoading.value = false;
}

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
  const result = dataOrThrow(await api.get<{ trend: TrendPoint[]; counts: SentimentCounts }>(`/sentiment/trend${query}`));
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
.sentiment-header { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 8px 16px 6px; }
.sentiment-heading { display: flex; align-items: baseline; gap: 10px; min-width: 0; }
.sentiment-header h2 { margin: 0; font-size: 16px; white-space: nowrap; }
.sentiment-sub { color: var(--text-secondary, #888); font-size: 11px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.sentiment-actions { flex: none; display: flex; gap: 6px; }
.sentiment-body { display: flex; flex: 1; min-height: 0; gap: 12px; padding: 8px 20px 20px; }
.sentiment-sidebar { width: 220px; flex-shrink: 0; border-right: 1px solid var(--border-color, #e5e5e5); padding-right: 12px; overflow-y: auto; }
.sentiment-main { flex: 1; min-width: 0; min-height: 0; overflow: hidden; display: flex; flex-direction: column; }
.sentiment-tabs { flex: 1; min-height: 0; display: flex; flex-direction: column; }
.sentiment-tabs :deep(.el-tabs__header) { flex: none; margin: 0 0 10px; }
.sentiment-tabs :deep(.el-tabs__content) { flex: 1; min-height: 0; overflow-y: auto; }
.sentiment-tabs :deep(.el-tab-pane) { height: 100%; }
.sentiment-list-pane, .sentiment-charts-pane { display: flex; flex-direction: column; gap: 14px; padding-bottom: 8px; }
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
.sentiment-filter { display: flex; align-items: center; gap: 8px; }
.sentiment-filter-label { font-size: 13px; color: var(--text-secondary, #888); }
.sentiment-summary-counts b { font-weight: 700; }
.sentiment-chart-card { border: 1px solid var(--border-color, #e5e5e5); border-radius: 10px; padding: 12px 14px; background: var(--el-bg-color, #fff); }
.sentiment-chart-tip { float: right; font-size: 11px; font-weight: 400; color: var(--text-secondary, #999); }
.sentiment-chart { width: 100%; }
.sentiment-chart-trend { height: 320px; }
.sentiment-chart-grid { display: grid; grid-template-columns: minmax(280px, 0.9fr) minmax(340px, 1.1fr); gap: 14px; }
.sentiment-chart-pie, .sentiment-chart-rate { height: 270px; }
.sentiment-chart-empty { height: 100%; display: grid; place-items: center; font-size: 13px; color: var(--text-secondary, #999); }
.sentiment-kline-card { border: 1px solid var(--border-color, #e5e5e5); border-radius: 10px; padding: 12px; background: var(--el-bg-color, #fff); }
.sentiment-kline-chart { width: 100%; height: 360px; }
.sentiment-kline-range { font-size: 12px; color: var(--text-secondary, #999); margin-top: 6px; }
.sentiment-news-list { display: flex; flex-direction: column; gap: 10px; }
.sentiment-news-item { padding: 10px 12px; border: 1px solid var(--border-color, #eee); border-radius: 10px; background: var(--el-bg-color, #fff); }
.sentiment-news-head { display: flex; align-items: center; gap: 8px; }
.sentiment-news-title { flex: 1; min-width: 0; color: inherit; text-decoration: none; font-size: 14px; font-weight: 500; }
.sentiment-news-title:hover { color: var(--el-color-primary, #409eff); }
.sentiment-saved { flex: none; font-size: 11px; color: var(--el-color-success, #67c23a); background: var(--el-color-success-light-9, #f0f9eb); border-radius: 999px; padding: 1px 7px; }
.sentiment-news-summary { margin: 6px 0 0; font-size: 12.5px; line-height: 1.6; color: var(--text-secondary, #888); display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
.sentiment-news-meta { font-size: 12px; color: var(--text-secondary, #999); margin-top: 4px; }

/* ===== 移动端适配（≤768px）：企业档案改横向滑动 chips，头部按钮换行，留白收紧 ===== */
@media (max-width: 768px) {
  .sentiment-header {
    flex-wrap: wrap;
    gap: 6px 10px;
    padding: 8px 12px 4px;
  }
  .sentiment-heading { flex: 1 1 100%; }
  .sentiment-header h2 { font-size: 15px; }
  .sentiment-sub { font-size: 11px; }
  .sentiment-actions { display: flex; gap: 6px; width: 100%; }
  .sentiment-actions .el-button { flex: 1; margin: 0; padding: 0 6px; }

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
  .sentiment-chart-grid { grid-template-columns: 1fr; }
  .sentiment-chart-trend { height: 300px; }
  .sentiment-chart-pie, .sentiment-chart-rate { height: 260px; }
  .sentiment-chart-tip { display: none; }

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
  .sentiment-header h2 { font-size: 15px; }
  .sentiment-sub { display: none; }
  .sentiment-actions .el-button { font-size: 12px; padding: 0 6px; }
}

/* ===== 应用内正文阅读覆盖层（Teleport 到 body）：与资讯流移动端阅读器同款定位 ===== */
.sentiment-reader-overlay {
  position: fixed;
  inset: 0;
  z-index: 3000;
  overflow: hidden;
  background: var(--color-surface);
}
</style>

<!-- NewsArticleReader 的排版样式在 news-app.css（News.vue 同款全局引入，Vite 按模块去重） -->
<style src="./news-app.css"></style>
