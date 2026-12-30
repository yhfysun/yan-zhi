<template>
  <div class="reqlogs">
    <!-- 顶部汇总：请求日志 / 应用 / 供应商 / 模型 -->
    <div class="rl-summary">
      <div class="rl-stat"><strong>{{ fmtStat(overview.requests) }}</strong><span>请求日志</span></div>
      <div class="rl-stat"><strong>{{ fmtStat(overview.apps) }}</strong><span>应用</span></div>
      <div class="rl-stat"><strong>{{ fmtStat(overview.platforms) }}</strong><span>供应商</span></div>
      <div class="rl-stat"><strong>{{ fmtStat(overview.models) }}</strong><span>模型</span></div>
      <div class="rl-actions">
        <el-button size="small" :icon="Refresh" :loading="loading" @click="reload">刷新</el-button>
        <el-button size="small" :icon="Download" @click="exportCsv">导出 CSV</el-button>
      </div>
    </div>

    <!-- 筛选条件固定顶部 -->
    <div class="rl-filters">
      <el-select v-model="filters.app" placeholder="全部应用" clearable size="small" @change="applyFilters">
        <el-option v-for="o in options.apps" :key="o.value" :label="`${o.value} (${o.cnt})`" :value="o.value" />
      </el-select>
      <el-select v-model="filters.platformId" placeholder="全部供应商" clearable size="small" @change="applyFilters">
        <el-option v-for="o in options.platforms" :key="o.value" :label="`${o.label || o.value} (${o.cnt})`" :value="o.value" />
      </el-select>
      <el-select v-model="filters.modelId" placeholder="全部模型" clearable size="small" @change="applyFilters">
        <el-option v-for="o in options.models" :key="o.value" :label="`${o.label || o.value} (${o.cnt})`" :value="o.value" />
      </el-select>
      <el-select v-model="filters.statusCode" placeholder="状态码" clearable size="small" @change="applyFilters">
        <el-option v-for="o in options.statusCodes" :key="o.value" :label="`${o.value} (${o.cnt})`" :value="o.value" />
      </el-select>
      <el-select v-model="filters.range" size="small" class="rl-range" @change="applyFilters">
        <el-option label="全部时间" value="" />
        <el-option label="近 24 小时" value="24h" />
        <el-option label="近 7 天" value="7d" />
        <el-option label="近 30 天" value="30d" />
        <el-option label="近 90 天" value="90d" />
      </el-select>
      <input v-model="filters.keyword" placeholder="搜索应用 / 供应商 / 模型..." class="rl-kw" @keyup.enter="applyFilters" />
      <el-button size="small" :icon="Search" @click="applyFilters">查询</el-button>
    </div>

    <!-- 列表独立滚动 -->
    <div class="rl-table-wrap">
      <table class="rl-table">
        <thead>
          <tr>
            <th class="c-time">时间</th>
            <th class="c-app">应用</th>
            <th class="c-vendor">供应商</th>
            <th class="c-model">模型</th>
            <th class="c-num">成本</th>
            <th class="c-num">新增输入</th>
            <th class="c-num">输出</th>
            <th class="c-num">缓存命中</th>
            <th class="c-num">速度</th>
            <th class="c-num">首字</th>
            <th class="c-code">状态码</th>
          </tr>
        </thead>
        <tbody>
          <tr v-if="loading && items.length === 0"><td colspan="11" class="rl-empty">加载中...</td></tr>
          <tr v-else-if="items.length === 0"><td colspan="11" class="rl-empty">暂无请求日志</td></tr>
          <tr v-for="it in items" :key="it.id">
            <td class="c-time">{{ fmtTime(it.createdAt) }}</td>
            <td class="c-app" :title="it.app">{{ it.app }}</td>
            <td class="c-vendor" :title="it.platformName">{{ it.platformName }}</td>
            <td class="c-model" :title="it.modelName">{{ it.modelName }}</td>
            <td class="c-num">{{ it.unpriced ? '未定价' : fmtCost(it.costCny) }}</td>
            <td class="c-num">{{ fmtNum(it.inputTokens) }}</td>
            <td class="c-num">{{ fmtNum(it.outputTokens) }}</td>
            <td class="c-num">{{ fmtNum(it.cacheReadTokens) }}</td>
            <td class="c-num">{{ it.speedTps == null ? '—' : `${it.speedTps} tok/s` }}</td>
            <td class="c-num">{{ it.firstTokenMs == null ? '—' : fmtMs(it.firstTokenMs) }}</td>
            <td class="c-code">{{ it.statusCode == null ? '—' : it.statusCode }}</td>
          </tr>
        </tbody>
      </table>
    </div>

    <div v-if="total > pageSize" class="rl-pager">
      <el-pagination
        small
        layout="total, prev, pager, next"
        :total="total"
        :page-size="pageSize"
        :current-page="page"
        background
        @current-change="onPage"
      />
    </div>
  </div>
</template>

<script setup lang="ts">
import { onMounted, reactive, ref } from 'vue';
import { Refresh, Download, Search } from '@element-plus/icons-vue';
import { api } from '../api/client';

interface RequestLogItem {
  id: string;
  createdAt: number;
  app: string;
  platformName: string;
  modelName: string;
  statusCode: number | null;
  unpriced: boolean;
  costCny: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  firstTokenMs: number | null;
  speedTps: number | null;
}

const pageSize = 50;
const loading = ref(false);
const items = ref<RequestLogItem[]>([]);
const total = ref(0);
const page = ref(1);
const overview = reactive({ requests: 0, apps: 0, platforms: 0, models: 0 });
const options = reactive<{ apps: any[]; platforms: any[]; models: any[]; statusCodes: any[] }>({
  apps: [], platforms: [], models: [], statusCodes: [],
});
const filters = reactive({
  app: '', platformId: '', modelId: '', statusCode: '' as string | number,
  range: '90d', keyword: '',
});

function fmtStat(n: any): string {
  return (Number(n) || 0).toLocaleString('en-US');
}
function fmtNum(n: any): string {
  const v = Number(n) || 0;
  if (v >= 1e6) return (v / 1e6).toFixed(1) + 'M';
  if (v >= 1e3) return (v / 1e3).toFixed(1) + 'K';
  return String(v);
}
function fmtCost(n: any): string {
  const v = Number(n) || 0;
  return v >= 0.01 ? `¥${v.toFixed(4)}` : `¥${v.toFixed(6)}`;
}
function fmtMs(ms: any): string {
  const v = Number(ms) || 0;
  return v >= 1000 ? `${(v / 1000).toFixed(2)}s` : `${Math.round(v)}ms`;
}
function fmtTime(ts: any): string {
  if (!ts) return '-';
  const d = new Date(Number(ts));
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}
function buildParams(): Record<string, string> {
  const p: Record<string, string> = {};
  if (filters.range) p.range = filters.range;
  if (filters.app) p.app = filters.app;
  if (filters.platformId) p.platformId = filters.platformId;
  if (filters.modelId) p.modelId = filters.modelId;
  if (filters.statusCode !== '') p.statusCode = String(filters.statusCode);
  if (filters.keyword) p.keyword = filters.keyword;
  return p;
}
function qsOf(extra: Record<string, string> = {}): string {
  const qs = new URLSearchParams({ ...buildParams(), ...extra }).toString();
  return qs ? `?${qs}` : '';
}

async function loadOptions() {
  const r: any = await api.get(`/llm/request-logs/options${qsOf()}`);
  const d = r?.data || {};
  options.apps = d.apps || [];
  options.platforms = d.platforms || [];
  options.models = d.models || [];
  options.statusCodes = d.statusCodes || [];
}
async function loadOverview() {
  const r: any = await api.get(`/llm/request-logs/overview${qsOf()}`);
  Object.assign(overview, r?.data || {});
}
async function loadItems() {
  loading.value = true;
  try {
    const r: any = await api.get(`/llm/request-logs${qsOf({ limit: String(pageSize), offset: String((page.value - 1) * pageSize) })}`);
    items.value = r?.data?.items || [];
    total.value = r?.data?.total || 0;
  } finally {
    loading.value = false;
  }
}
function applyFilters() { page.value = 1; loadOverview(); loadItems(); }
function onPage(p: number) { page.value = p; loadItems(); }
function reload() { loadOptions(); applyFilters(); }
function exportCsv() {
  const head = ['时间', '应用', '供应商', '模型', '成本', '新增输入', '输出', '缓存命中', '速度', '首字', '状态码'];
  const lines = items.value.map((it) => [
    fmtTime(it.createdAt), it.app, it.platformName, it.modelName,
    it.unpriced ? '未定价' : it.costCny, it.inputTokens, it.outputTokens, it.cacheReadTokens,
    it.speedTps == null ? '' : `${it.speedTps} tok/s`,
    it.firstTokenMs == null ? '' : it.firstTokenMs,
    it.statusCode == null ? '' : it.statusCode,
  ].map((v) => `"${String(v).replace(/"/g, '""')}"`).join(','));
  const blob = new Blob(['\uFEFF' + [head.join(','), ...lines].join('\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `request-logs-${Date.now()}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}
onMounted(() => reload());
</script>

<style scoped>
.reqlogs {
  display: flex;
  flex-direction: column;
  min-height: 0;
  height: 100%;
  gap: 10px;
}
.rl-summary {
  display: flex;
  align-items: center;
  gap: 18px;
  flex-wrap: wrap;
  flex-shrink: 0;
}
.rl-stat { display: flex; align-items: baseline; gap: 6px; }
.rl-stat strong { font-size: 18px; color: var(--color-text); font-weight: 700; }
.rl-stat span { font-size: 12px; color: var(--color-text-secondary); }
.rl-actions { margin-left: auto; display: flex; gap: 8px; }

.rl-filters {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
  align-items: center;
  padding: 8px 10px;
  border-radius: 10px;
  border: 1px solid var(--glass-border);
  background: var(--el-bg-color, #fff);
  flex-shrink: 0;
}
.rl-filters .el-select { width: 136px; }
.rl-range { width: 118px !important; }
.rl-kw {
  flex: 1;
  min-width: 180px;
  height: 32px;
  padding: 0 10px;
  border: 1px solid var(--glass-border);
  border-radius: 6px;
  background: transparent;
  color: var(--color-text);
  font-size: 12px;
  outline: none;
}

.rl-table-wrap {
  flex: 1;
  min-height: 0;
  overflow: auto;
  border: 1px solid var(--glass-border);
  border-radius: 10px;
  background: var(--el-bg-color, #fff);
}
.rl-table { width: 100%; border-collapse: collapse; font-size: 12px; table-layout: fixed; }
.rl-table th {
  position: sticky;
  top: 0;
  z-index: 1;
  text-align: left;
  padding: 8px 10px;
  font-weight: 600;
  color: var(--color-text-secondary);
  background: var(--el-bg-color, #fff);
  border-bottom: 1px solid var(--glass-border);
  white-space: nowrap;
}
.rl-table td {
  padding: 7px 10px;
  color: var(--color-text);
  border-bottom: 1px solid var(--glass-border);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.rl-table tbody tr:hover td { background: var(--el-fill-color-light, rgba(128,128,128,.06)); }
.c-time { width: 152px; }
.c-app { width: 116px; }
.c-vendor { width: 124px; }
.c-model { width: 140px; }
.c-num { width: 84px; text-align: right !important; font-variant-numeric: tabular-nums; }
.c-code { width: 66px; text-align: right !important; }
.rl-empty { text-align: center; padding: 40px 0; color: var(--color-text-secondary); }
.rl-pager { display: flex; justify-content: flex-end; flex-shrink: 0; }
</style>
