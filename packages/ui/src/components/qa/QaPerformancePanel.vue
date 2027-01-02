<template>
  <section class="qa-feature-panel">
    <header class="qa-feature-head">
      <div>
        <span class="qa-feature-eyebrow">性能测试</span>
        <h2>HTTP / HTTPS 压测</h2>
      </div>
      <div class="qa-perf-head-actions">
        <button type="button" :class="{ active: showImport }" @click="showImport = !showImport">导入用例 / 结果</button>
        <button type="button" @click="openTemplate">报告模板</button>
        <button type="button" class="qa-perf-primary" :disabled="!history.length" @click="generateReport">生成正式报告</button>
      </div>
    </header>

    <div v-if="showImport" class="qa-perf-import">
      <div class="qa-perf-import-head">
        <strong>导入他人提供的用例或结果</strong>
        <span>支持 JMX / k6 JS / Locust PY / HAR / JTL / k6 JSON / 言智 JSON·YAML；脚本只做静态解析</span>
      </div>
      <div class="qa-perf-import-row">
        <input v-model="importFilename" placeholder="文件名（可选，如 plan.jmx / result.jtl）" aria-label="导入文件名" />
        <select v-model="importFormat" class="qa-native-select" aria-label="导入格式">
          <option value="auto">自动识别</option>
          <option value="jmx">JMeter .jmx</option>
          <option value="k6">k6 .js</option>
          <option value="locust">Locust .py</option>
          <option value="har">HAR .har</option>
          <option value="jtl">JMeter .jtl / CSV</option>
          <option value="k6-json">k6 summary JSON</option>
          <option value="json">言智 JSON</option>
          <option value="yaml">言智 YAML</option>
        </select>
        <button type="button" :disabled="importBusy" @click="importArtifact">{{ importBusy ? '解析中' : '解析并导入' }}</button>
      </div>
      <textarea v-model="importText" class="qa-code-input" spellcheck="false" rows="4" placeholder="粘贴文件内容，或通过上方文件名让系统识别格式" />
      <div v-if="importNote" class="qa-perf-import-note">{{ importNote }}</div>
      <div v-if="importWarnings.length" class="qa-perf-import-warnings">
        <div v-for="(warning, index) in importWarnings" :key="index">{{ warning }}</div>
      </div>
    </div>

    <SplitPane
      class="qa-perf-workspace"
      storage-key="qa-perf-layout"
      :default-size="640"
      :min="420"
      :max="1100"
      aria-label="调整压测配置与结果宽度"
    >
      <template #first>
    <div v-if="cases.length" class="qa-perf-cases">
      <div class="qa-perf-history-head"><strong>性能用例库</strong><span>{{ cases.length }} 条</span></div>
      <div class="qa-perf-case-list">
        <div v-for="item in cases" :key="item.id" class="qa-perf-case">
          <button type="button" :class="{ active: caseId === item.id }" @click="applyCase(item)">
            <span>{{ item.name }}</span>
            <span class="qa-perf-history-meta">{{ item.source === 'imported' ? '导入' : '自编' }} · 并发 {{ item.concurrency }} · {{ item.durationSec }}s · {{ item.steps.length }} 步</span>
          </button>
          <button type="button" class="qa-perf-case-del" title="删除用例" @click="removeCase(item.id)">×</button>
        </div>
      </div>
    </div>

    <div class="qa-perf-form">
      <div class="qa-perf-row">
        <select v-model="form.method" class="qa-native-select qa-perf-method" aria-label="请求方法">
          <option v-for="method in methods" :key="method" :value="method">{{ method }}</option>
        </select>
        <input v-model="form.url" class="qa-url-input" placeholder="https://target.example.com/api/health" aria-label="压测 URL" />
        <button class="qa-send-btn" type="button" :disabled="running || !form.confirmed" @click="start">
          <el-icon><Play /></el-icon>
          <span>{{ running ? '压测中' : '开始压测' }}</span>
        </button>
      </div>

      <div class="qa-perf-grid">
        <label><span>并发</span><input v-model.number="form.concurrency" type="number" min="1" max="200" /></label>
        <label><span>持续时间 s</span><input v-model.number="form.durationSec" type="number" min="1" max="300" /></label>
        <label><span>爬坡时间 s</span><input v-model.number="form.rampUpSec" type="number" min="0" max="60" /></label>
        <label><span>单请求超时 ms</span><input v-model.number="form.timeoutMs" type="number" min="100" max="60000" /></label>
      </div>

      <div class="qa-perf-two">
        <label class="qa-field">
          <span>请求头</span>
          <textarea v-model="headersText" class="qa-code-input" spellcheck="false" placeholder="Authorization: Bearer ..." />
        </label>
        <label class="qa-field">
          <span>请求体</span>
          <textarea v-model="form.body" class="qa-code-input" spellcheck="false" placeholder="{ }" />
        </label>
      </div>

      <label class="qa-perf-confirm">
        <input v-model="form.confirmed" type="checkbox" />
        <span>已获得目标授权，并确认压测会给目标带来真实负载</span>
      </label>

      <div class="qa-perf-thresholds">
        <span>验收阈值与报告环境（生成正式报告时使用）</span>
        <div class="qa-perf-grid">
          <label><span>P95 上限 ms</span><input v-model.number="thresholds.p95Ms" type="number" min="1" placeholder="未设" /></label>
          <label><span>错误率上限 %</span><input v-model.number="thresholds.errorRatePct" type="number" min="0" step="0.1" placeholder="未设" /></label>
          <label><span>最低 RPS</span><input v-model.number="thresholds.minRps" type="number" min="1" placeholder="未设" /></label>
          <label><span>环境说明</span><input v-model="environmentNote" placeholder="未提供则报告写明未提供" /></label>
        </div>
      </div>
    </div>

      </template>
      <template #second>
    <div v-if="history.length" class="qa-perf-history">
      <div class="qa-perf-history-head">
        <strong>最近压测</strong>
        <span>{{ history.length }} 条记录</span>
      </div>
      <div class="qa-perf-history-list">
        <button
          v-for="item in history.slice(0, 8)"
          :key="item.id"
          type="button"
          :class="{ active: result?.id === item.id }"
          @click="result = item"
        >
          <span class="qa-perf-history-method">{{ item.method }}</span>
          <span class="qa-perf-history-url">{{ item.url }}</span>
          <span class="qa-perf-history-meta">{{ item.requestsPerSecond }} RPS · P95 {{ item.p95Ms }} ms</span>
          <label class="qa-perf-report-pick" @click.stop><input v-model="reportRunIds" type="checkbox" :value="item.id" /><span>纳入报告</span></label>
        </button>
      </div>
    </div>

    <div v-if="result" class="qa-perf-result">
      <div class="qa-perf-kpis">
        <div><span>总请求</span><strong>{{ result.totalRequests }}</strong></div>
        <div><span>吞吐 RPS</span><strong>{{ result.requestsPerSecond }}</strong></div>
        <div><span>成功 / 错误</span><strong>{{ result.successRequests }} / {{ result.errorRequests }}</strong></div>
        <div><span>P50</span><strong>{{ result.p50Ms }} ms</strong></div>
        <div><span>P95</span><strong>{{ result.p95Ms }} ms</strong></div>
        <div><span>P99</span><strong>{{ result.p99Ms }} ms</strong></div>
        <div><span>最大延迟</span><strong>{{ result.maxMs }} ms</strong></div>
        <div><span>接收字节</span><strong>{{ formatBytes(result.bytesReceived) }}</strong></div>
      </div>
      <div v-if="result.errors.length" class="qa-perf-errors">
        <div v-for="item in result.errors" :key="item.message">
          <span>{{ item.message }}</span><strong>{{ item.count }}</strong>
        </div>
      </div>
    </div>
    <div v-if="!history.length" class="qa-perf-empty-result">
      <strong>还没有压测记录</strong>
      <span>左侧填写目标 URL、并发与持续时间，勾选授权确认后开始压测；结果 KPI 与错误分布会显示在这里。</span>
    </div>
      </template>
    </SplitPane>

    <QaReportPreview
      v-model:visible="previewVisible"
      :title="previewTitle"
      :markdown="previewMarkdown"
      :filename="previewFilename"
    />
  </section>
</template>

<script setup lang="ts">
import { onBeforeUnmount, onMounted, reactive, ref } from 'vue';
import { ElMessage } from 'element-plus';
import { Timer, VideoPlay as Play } from '@element-plus/icons-vue';
import type { QaPerformanceImportResult, QaPerformanceResult, QaPerformanceTestCase } from '@yan-zhi/shared';
import { api } from '../../api/client';
import QaReportPreview from './QaReportPreview.vue';
import SplitPane from '../common/SplitPane.vue';

const methods = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'];
const form = reactive({
  url: '',
  method: 'GET',
  concurrency: 20,
  durationSec: 10,
  rampUpSec: 0,
  timeoutMs: 10000,
  body: '',
  confirmed: false,
});
const headersText = ref('');
const running = ref(false);
const result = ref<QaPerformanceResult | null>(null);
const history = ref<QaPerformanceResult[]>([]);
const cases = ref<QaPerformanceTestCase[]>([]);
const caseId = ref('');
const thresholds = reactive({ p95Ms: undefined as number | undefined, errorRatePct: undefined as number | undefined, minRps: undefined as number | undefined });
const environmentNote = ref('');
const reportRunIds = ref<string[]>([]);
const showImport = ref(false);
const importText = ref('');
const importFilename = ref('');
const importFormat = ref('auto');
const importBusy = ref(false);
const importNote = ref('');
const importWarnings = ref<string[]>([]);
const previewVisible = ref(false);
const previewTitle = ref('性能测试报告模板');
const previewMarkdown = ref('');
const previewFilename = ref('performance-report-template.md');

function parseHeaders(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    const index = trimmed.indexOf(':');
    if (index > 0) out[trimmed.slice(0, index).trim()] = trimmed.slice(index + 1).trim();
  }
  return out;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

async function start(): Promise<void> {
  if (running.value) return;
  if (!/^https?:\/\//i.test(form.url.trim())) {
    ElMessage.warning('请输入 http:// 或 https:// 开头的目标 URL');
    return;
  }
  if (!form.confirmed) {
    ElMessage.warning('请先确认已获得目标授权');
    return;
  }
  running.value = true;
  result.value = null;
  try {
    const res = await api.post<QaPerformanceResult>('/plugin/qa-mode/performance/run', {
      url: form.url.trim(),
      method: form.method,
      concurrency: form.concurrency,
      durationMs: form.durationSec * 1000,
      rampUpMs: form.rampUpSec * 1000,
      timeoutMs: form.timeoutMs,
      headers: parseHeaders(headersText.value),
      body: form.body,
      confirmed: form.confirmed,
    });
    if ('error' in res) {
      ElMessage.error(String(res.error));
      return;
    }
    result.value = res.data;
    history.value = [res.data, ...history.value.filter((item) => item.id !== res.data.id)].slice(0, 50);
    if (!reportRunIds.value.length) reportRunIds.value = [res.data.id];
  } finally {
    running.value = false;
  }
}

function openPreview(title: string, markdown: string, filename: string): void {
  previewTitle.value = title;
  previewMarkdown.value = markdown;
  previewFilename.value = filename;
  previewVisible.value = true;
}

async function openTemplate(): Promise<void> {
  const res = await api.get<{ performance: string; security: string }>('/plugin/qa-mode/report/templates');
  if ('error' in res) {
    ElMessage.error(String(res.error));
    return;
  }
  openPreview('性能测试报告模板', res.data.performance, 'performance-report-template.md');
}

function applyCase(item: QaPerformanceTestCase): void {
  caseId.value = item.id;
  form.concurrency = item.concurrency;
  form.durationSec = item.durationSec;
  form.rampUpSec = item.rampUpSec;
  if (item.timeoutMs) form.timeoutMs = item.timeoutMs;
  const first = item.steps[0];
  if (first) {
    form.url = first.url;
    form.method = methods.includes(first.method) ? first.method : 'GET';
    headersText.value = Object.entries(first.headers || {}).map(([k, v]) => `${k}: ${v}`).join('\n');
    form.body = first.body || '';
  }
  thresholds.p95Ms = item.thresholds?.p95Ms;
  thresholds.errorRatePct = item.thresholds?.errorRatePct;
  thresholds.minRps = item.thresholds?.minRps;
  if (item.steps.length > 1) ElMessage.info('该用例含多个步骤，当前压测器只执行首个 URL；报告会如实标注未覆盖串联');
}

async function removeCase(id: string): Promise<void> {
  const res = await api.delete(`/plugin/qa-mode/performance/cases/${encodeURIComponent(id)}`);
  if ('error' in res) {
    ElMessage.error(String(res.error));
    return;
  }
  cases.value = cases.value.filter((item) => item.id !== id);
  if (caseId.value === id) caseId.value = '';
}

async function importArtifact(): Promise<void> {
  if (importBusy.value) return;
  importBusy.value = true;
  importNote.value = '';
  importWarnings.value = [];
  try {
    const res = await api.post<QaPerformanceImportResult>('/plugin/qa-mode/performance/cases/import', {
      text: importText.value,
      filename: importFilename.value,
      format: importFormat.value,
      save: true,
    });
    if ('error' in res) {
      ElMessage.error(String(res.error));
      return;
    }
    const data = res.data;
    importWarnings.value = data.warnings || [];
    if (data.kind === 'case' && data.case) {
      importNote.value = `已导入用例：${data.case.name}（${data.case.steps.length} 步，并发 ${data.case.concurrency}，${data.case.durationSec}s）`;
      await loadCases();
    } else {
      const imported = data.results?.length || (data.result ? 1 : 0);
      importNote.value = `已导入 ${imported} 条既有压测结果，已写入历史，可直接生成正式报告`;
      await loadHistory();
    }
    importText.value = '';
  } finally {
    importBusy.value = false;
  }
}

async function generateReport(): Promise<void> {
  const runIds = reportRunIds.value.length ? reportRunIds.value : history.value.slice(0, 1).map((r) => r.id);
  if (!runIds.length) {
    ElMessage.warning('请先运行压测或导入结果');
    return;
  }
  const payload: Record<string, unknown> = {
    runIds,
    caseId: caseId.value || undefined,
    thresholds: {
      ...(thresholds.p95Ms ? { p95Ms: thresholds.p95Ms } : {}),
      ...(thresholds.errorRatePct !== undefined ? { errorRatePct: thresholds.errorRatePct } : {}),
      ...(thresholds.minRps ? { minRps: thresholds.minRps } : {}),
    },
    environmentNote: environmentNote.value,
  };
  const res = await api.post<{ report: { id: string }; markdown: string }>('/plugin/qa-mode/performance/report', payload);
  if ('error' in res) {
    ElMessage.error(String(res.error));
    return;
  }
  openPreview(`性能测试报告 — ${res.data.report.id}`, res.data.markdown, `${res.data.report.id}.md`);
}

async function loadCases(): Promise<void> {
  const res = await api.get<QaPerformanceTestCase[]>('/plugin/qa-mode/performance/cases');
  if ('error' in res) return;
  cases.value = res.data || [];
}

async function loadHistory(): Promise<void> {
  const res = await api.get<QaPerformanceResult[]>('/plugin/qa-mode/performance/runs');
  if ('error' in res) return;
  history.value = res.data || [];
  if (!reportRunIds.value.length && history.value.length) reportRunIds.value = [history.value[0].id];
}

function onHandoff(event: Event): void {
  const detail = (event as CustomEvent<{
    method?: string; url?: string; headers?: Record<string, string>; body?: string;
  }>).detail;
  if (!detail?.url) return;
  form.url = detail.url;
  if (detail.method && methods.includes(detail.method)) form.method = detail.method;
  headersText.value = Object.entries(detail.headers || {}).map(([k, v]) => `${k}: ${v}`).join('\n');
  form.body = detail.body || '';
  // 压测会产生真实负载，授权确认绝不随上下文流转自动勾选
  form.confirmed = false;
  ElMessage.success('已带入当前请求；开始压测前请重新确认目标授权');
}

onMounted(() => {
  window.addEventListener('yz:qa-send-to-performance', onHandoff);
  void Promise.all([loadHistory(), loadCases()]);
});

onBeforeUnmount(() => window.removeEventListener('yz:qa-send-to-performance', onHandoff));
</script>

<style scoped>
.qa-feature-panel { height: 100%; min-height: 0; display: flex; flex-direction: column; overflow: hidden; padding: 18px 20px 28px; background: var(--color-bg, #f6f7f9); color: var(--color-text, #1f2933); }
.qa-perf-workspace { flex: 1 1 auto; min-height: 0; display: flex; margin-top: 10px; }
.qa-perf-workspace > .yz-split-first { padding-right: 12px; overflow-y: auto; }
.qa-perf-workspace > .yz-split-second { padding-left: 12px; overflow-y: auto; }
.qa-perf-empty-result { margin-top: 14px; padding: 28px 20px; border: 1px dashed var(--color-border, #d9dee5); border-radius: 10px; text-align: center; color: var(--color-text-secondary, #667085); background: var(--color-surface, #fff); }
.qa-perf-empty-result strong { display: block; margin-bottom: 6px; color: var(--color-text, #1f2933); }
.qa-perf-empty-result span { display: block; max-width: 420px; margin: 0 auto; font-size: 12px; line-height: 1.6; }
.qa-feature-head { flex: 0 0 auto; display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; margin-bottom: 14px; }
.qa-feature-eyebrow { display: block; margin-bottom: 3px; color: var(--color-text-secondary, #667085); font-size: 11px; }
.qa-feature-head h2 { margin: 0; font-size: 18px; }
.qa-feature-chip { display: inline-flex; align-items: center; gap: 5px; padding: 5px 9px; border-radius: 6px; color: #0f766e; background: color-mix(in srgb, #0f766e 10%, transparent); font-size: 12px; }
.qa-perf-form { flex: 0 0 auto; margin-top: 12px; padding: 14px; border: 1px solid var(--color-border, #d9dee5); border-radius: 8px; background: var(--color-surface, #fff); }
.qa-perf-row { display: flex; gap: 8px; margin-bottom: 12px; }
.qa-perf-method { width: 100px; }
.qa-perf-grid { display: grid; grid-template-columns: repeat(4, minmax(110px, 1fr)); gap: 10px; margin-bottom: 12px; }
.qa-perf-grid label { display: flex; flex-direction: column; gap: 4px; color: var(--color-text-secondary, #667085); font-size: 11px; }
.qa-perf-grid input { padding: 7px 8px; color: var(--color-text, #1f2933); background: var(--color-surface-sunken, #f8fafc); border: 1px solid var(--color-border, #d9dee5); border-radius: 6px; }
.qa-perf-two { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; margin-bottom: 12px; }
.qa-perf-confirm { display: flex; align-items: center; gap: 7px; color: var(--color-text-secondary, #667085); font-size: 12px; }
.qa-perf-history { margin-top: 14px; }
.qa-perf-history-head { display: flex; align-items: baseline; justify-content: space-between; gap: 10px; margin-bottom: 7px; font-size: 12px; color: var(--color-text-secondary, #667085); }
.qa-perf-history-head strong { color: var(--color-text, #1f2933); font-size: 13px; }
.qa-perf-history-list { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 6px; }
.qa-perf-history-list button { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 3px 7px; padding: 8px 9px; text-align: left; color: var(--color-text, #1f2933); background: var(--color-surface, #fff); border: 1px solid var(--color-border, #d9dee5); border-radius: 7px; cursor: pointer; }
.qa-perf-history-list button.active { border-color: #0f766e; box-shadow: 0 0 0 1px color-mix(in srgb, #0f766e 18%, transparent); }
.qa-perf-history-method { color: #0f766e; font-size: 10px; font-weight: 700; }
.qa-perf-history-url { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 12px; }
.qa-perf-history-meta { grid-column: 1 / -1; color: var(--color-text-secondary, #667085); font-size: 10px; }
.qa-perf-result { margin-top: 14px; }
.qa-perf-kpis { display: grid; grid-template-columns: repeat(4, minmax(120px, 1fr)); gap: 8px; }
.qa-perf-kpis > div { padding: 10px 12px; border: 1px solid var(--color-border, #d9dee5); border-radius: 7px; background: var(--color-surface, #fff); }
.qa-perf-kpis span { display: block; margin-bottom: 4px; color: var(--color-text-secondary, #667085); font-size: 11px; }
.qa-perf-kpis strong { font-size: 17px; }
.qa-perf-errors { margin-top: 10px; padding: 10px 12px; border: 1px solid color-mix(in srgb, #be123c 35%, var(--color-border, #d9dee5)); border-radius: 7px; color: #be123c; background: #fff1f2; font-size: 12px; }
.qa-perf-errors > div { display: flex; justify-content: space-between; gap: 10px; padding: 3px 0; }
.qa-perf-head-actions { display: flex; flex-wrap: wrap; gap: 6px; }
.qa-perf-head-actions button { padding: 6px 10px; border: 1px solid var(--color-border, #d9dee5); border-radius: 6px; background: var(--color-surface, #fff); color: var(--color-text, #1f2933); font-size: 12px; cursor: pointer; }
.qa-perf-head-actions button.active { border-color: #0f766e; color: #0f766e; }
.qa-perf-head-actions button.qa-perf-primary { border-color: #0f766e; background: #0f766e; color: #fff; }
.qa-perf-import, .qa-perf-cases, .qa-perf-thresholds { flex: 0 0 auto; max-width: none; margin-top: 12px; padding: 12px 14px; border: 1px solid var(--color-border, #d9dee5); border-radius: 8px; background: var(--color-surface, #fff); }
.qa-perf-import-head { display: flex; flex-direction: column; gap: 3px; margin-bottom: 10px; font-size: 12px; }
.qa-perf-import-head span { color: var(--color-text-secondary, #667085); }
.qa-perf-import-row { display: flex; gap: 8px; margin-bottom: 8px; }
.qa-perf-import-row input { flex: 1; min-width: 0; padding: 7px 9px; border: 1px solid var(--color-border, #d9dee5); border-radius: 6px; background: var(--color-surface-sunken, #f8fafc); color: var(--color-text, #1f2933); font-size: 12px; }
.qa-perf-import-row button { padding: 7px 12px; border: 1px solid #0f766e; border-radius: 6px; background: #0f766e; color: #fff; font-size: 12px; cursor: pointer; }
.qa-perf-import .qa-code-input { width: 100%; min-height: 76px; padding: 8px; border: 1px solid var(--color-border, #d9dee5); border-radius: 6px; background: var(--color-surface-sunken, #f8fafc); color: var(--color-text, #1f2933); font: 12px/1.5 ui-monospace, monospace; }
.qa-perf-import-note { margin-top: 8px; color: #0f766e; font-size: 12px; }
.qa-perf-import-warnings { margin-top: 6px; padding: 8px 10px; border-radius: 6px; background: #fffbeb; color: #92400e; font-size: 11px; }
.qa-perf-case-list { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 6px; }
.qa-perf-case { display: flex; align-items: stretch; gap: 4px; }
.qa-perf-case > button:first-child { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 3px; padding: 8px 9px; text-align: left; border: 1px solid var(--color-border, #d9dee5); border-radius: 7px; background: var(--color-surface, #fff); color: var(--color-text, #1f2933); cursor: pointer; }
.qa-perf-case > button:first-child.active { border-color: #0f766e; }
.qa-perf-case-del { width: 28px; border: 1px solid var(--color-border, #d9dee5); border-radius: 7px; background: var(--color-surface, #fff); color: var(--color-text-secondary, #667085); cursor: pointer; }
.qa-perf-thresholds > span { display: block; margin-bottom: 8px; color: var(--color-text-secondary, #667085); font-size: 11px; }
.qa-perf-thresholds .qa-perf-grid { margin-bottom: 0; }
.qa-perf-report-pick { grid-column: 1 / -1; display: flex; align-items: center; gap: 5px; margin-top: 4px; color: var(--color-text-secondary, #667085); font-size: 11px; }
@media (max-width: 780px) {
  .qa-feature-panel { padding: 14px 12px 24px; }
  .qa-feature-head { flex-direction: column; }
  .qa-perf-row, .qa-perf-import-row { flex-direction: column; }
  .qa-perf-method { width: 100%; }
  .qa-perf-grid, .qa-perf-kpis, .qa-perf-case-list { grid-template-columns: 1fr 1fr; }
  .qa-perf-two { grid-template-columns: 1fr; }
  .qa-perf-history-list { grid-template-columns: 1fr; }
}
</style>
