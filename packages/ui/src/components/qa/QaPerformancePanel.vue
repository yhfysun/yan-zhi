<template>
  <section class="qa-feature-panel">
    <header class="qa-feature-head">
      <div>
        <span class="qa-feature-eyebrow">性能测试</span>
        <h2>HTTP / HTTPS 压测</h2>
      </div>
      <span class="qa-feature-chip"><el-icon><Timer /></el-icon>并发与延迟分布</span>
    </header>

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
    </div>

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
  </section>
</template>

<script setup lang="ts">
import { onMounted, reactive, ref } from 'vue';
import { ElMessage } from 'element-plus';
import { Timer, VideoPlay as Play } from '@element-plus/icons-vue';
import type { QaPerformanceResult } from '@yan-zhi/shared';
import { api } from '../../api/client';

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
  } finally {
    running.value = false;
  }
}

async function loadHistory(): Promise<void> {
  const res = await api.get<QaPerformanceResult[]>('/plugin/qa-mode/performance/runs');
  if ('error' in res) return;
  history.value = res.data || [];
}

onMounted(() => {
  void loadHistory();
});
</script>

<style scoped>
.qa-feature-panel { height: 100%; min-height: 0; overflow-y: auto; padding: 18px 20px 28px; background: var(--color-bg, #f6f7f9); color: var(--color-text, #1f2933); }
.qa-feature-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; margin-bottom: 14px; }
.qa-feature-eyebrow { display: block; margin-bottom: 3px; color: var(--color-text-secondary, #667085); font-size: 11px; }
.qa-feature-head h2 { margin: 0; font-size: 18px; }
.qa-feature-chip { display: inline-flex; align-items: center; gap: 5px; padding: 5px 9px; border-radius: 6px; color: #0f766e; background: color-mix(in srgb, #0f766e 10%, transparent); font-size: 12px; }
.qa-perf-form { max-width: 960px; padding: 14px; border: 1px solid var(--color-border, #d9dee5); border-radius: 8px; background: var(--color-surface, #fff); }
.qa-perf-row { display: flex; gap: 8px; margin-bottom: 12px; }
.qa-perf-method { width: 100px; }
.qa-perf-grid { display: grid; grid-template-columns: repeat(4, minmax(110px, 1fr)); gap: 10px; margin-bottom: 12px; }
.qa-perf-grid label { display: flex; flex-direction: column; gap: 4px; color: var(--color-text-secondary, #667085); font-size: 11px; }
.qa-perf-grid input { padding: 7px 8px; color: var(--color-text, #1f2933); background: var(--color-surface-sunken, #f8fafc); border: 1px solid var(--color-border, #d9dee5); border-radius: 6px; }
.qa-perf-two { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; margin-bottom: 12px; }
.qa-perf-confirm { display: flex; align-items: center; gap: 7px; color: var(--color-text-secondary, #667085); font-size: 12px; }
.qa-perf-history { max-width: 960px; margin-top: 14px; }
.qa-perf-history-head { display: flex; align-items: baseline; justify-content: space-between; gap: 10px; margin-bottom: 7px; font-size: 12px; color: var(--color-text-secondary, #667085); }
.qa-perf-history-head strong { color: var(--color-text, #1f2933); font-size: 13px; }
.qa-perf-history-list { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 6px; }
.qa-perf-history-list button { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 3px 7px; padding: 8px 9px; text-align: left; color: var(--color-text, #1f2933); background: var(--color-surface, #fff); border: 1px solid var(--color-border, #d9dee5); border-radius: 7px; cursor: pointer; }
.qa-perf-history-list button.active { border-color: #0f766e; box-shadow: 0 0 0 1px color-mix(in srgb, #0f766e 18%, transparent); }
.qa-perf-history-method { color: #0f766e; font-size: 10px; font-weight: 700; }
.qa-perf-history-url { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 12px; }
.qa-perf-history-meta { grid-column: 1 / -1; color: var(--color-text-secondary, #667085); font-size: 10px; }
.qa-perf-result { max-width: 960px; margin-top: 14px; }
.qa-perf-kpis { display: grid; grid-template-columns: repeat(4, minmax(120px, 1fr)); gap: 8px; }
.qa-perf-kpis > div { padding: 10px 12px; border: 1px solid var(--color-border, #d9dee5); border-radius: 7px; background: var(--color-surface, #fff); }
.qa-perf-kpis span { display: block; margin-bottom: 4px; color: var(--color-text-secondary, #667085); font-size: 11px; }
.qa-perf-kpis strong { font-size: 17px; }
.qa-perf-errors { margin-top: 10px; padding: 10px 12px; border: 1px solid color-mix(in srgb, #be123c 35%, var(--color-border, #d9dee5)); border-radius: 7px; color: #be123c; background: #fff1f2; font-size: 12px; }
.qa-perf-errors > div { display: flex; justify-content: space-between; gap: 10px; padding: 3px 0; }
@media (max-width: 780px) {
  .qa-feature-panel { padding: 14px 12px 24px; }
  .qa-feature-head { flex-direction: column; }
  .qa-perf-row { flex-direction: column; }
  .qa-perf-method { width: 100%; }
  .qa-perf-grid, .qa-perf-kpis { grid-template-columns: 1fr 1fr; }
  .qa-perf-two { grid-template-columns: 1fr; }
  .qa-perf-history-list { grid-template-columns: 1fr; }
}
</style>
