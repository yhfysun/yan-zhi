<template>
  <section class="qa-feature-panel">
    <header class="qa-feature-head">
      <div>
        <span class="qa-feature-eyebrow">HCL AppScan Standard</span>
        <h2>AppScan CLI 扫描</h2>
      </div>
      <div class="qa-appscan-head-side">
        <button class="qa-appscan-native" type="button" @click="emit('open-security')">原生安全扫描</button>
        <span class="qa-appscan-state" :class="{ available: status?.available }">
          <el-icon><component :is="status?.available ? CircleCheck : Warning" /></el-icon>
          <span>{{ status?.available ? 'AppScanCMD 可用' : '未检测到 AppScan' }}</span>
        </span>
      </div>
    </header>

    <div class="qa-appscan-card">
      <div class="qa-appscan-status">
        <span>{{ status?.message || '正在检测本机 AppScan Standard…' }}</span>
        <button type="button" title="重新检测" aria-label="重新检测" @click="loadStatus">
          <el-icon><Refresh /></el-icon>
        </button>
      </div>
      <div v-if="status?.commandPath" class="qa-appscan-path">{{ status.commandPath }}</div>
      <p class="qa-appscan-note">AppScan Standard 是本机可选 CLI。扫描历史、严重度、证据、基线、报告和复测由「安全与渗透」原生提供，不依赖本机安装。</p>

      <div class="qa-appscan-form">
        <label class="qa-field">
          <span>目标 URL</span>
          <input v-model="form.targetUrl" class="qa-url-input" placeholder="https://authorized-target.example.com" />
        </label>
        <div class="qa-appscan-grid">
          <label>
            <span>扫描模板</span>
            <select v-model="form.template" class="qa-native-select">
              <option value="quick">Quick and Light Scan</option>
              <option value="regular">Regular Scan</option>
            </select>
          </label>
          <label>
            <span>报告类型</span>
            <select v-model="form.reportType" class="qa-native-select">
              <option value="Html">HTML</option>
              <option value="Xml">XML</option>
              <option value="Pdf">PDF</option>
              <option value="Txt">TXT</option>
            </select>
          </label>
          <label class="qa-appscan-wide">
            <span>基于已有 .scan 扫描（可选，优先于模板）</span>
            <input v-model="form.baseScanPath" class="qa-url-input" placeholder="D:\scans\baseline.scan" />
          </label>
        </div>
        <label class="qa-appscan-confirm">
          <input v-model="form.confirmed" type="checkbox" />
          <span>已获得目标书面授权，并确认 AppScan 会产生主动扫描流量</span>
        </label>
        <button
          class="qa-send-btn qa-appscan-run"
          type="button"
          :disabled="running || !status?.available || !form.confirmed"
          @click="run"
        >
          <el-icon><VideoPlay as Play /></el-icon>
          <span>{{ running ? 'AppScan 执行中' : '启动 AppScan' }}</span>
        </button>
      </div>

      <div v-if="result" class="qa-appscan-result" :class="{ failed: !result.ok }">
        <div class="qa-appscan-result-head">
          <strong>{{ result.message }}</strong>
          <span>{{ result.durationMs }} ms</span>
        </div>
        <div v-if="result.scanPath || result.reportPath" class="qa-appscan-artifacts">
          <span v-if="result.scanPath">扫描文件：{{ result.scanPath }}</span>
          <span v-if="result.reportPath">报告文件：{{ result.reportPath }}</span>
        </div>
        <details v-if="result.stdout" open>
          <summary>标准输出</summary>
          <pre>{{ result.stdout }}</pre>
        </details>
        <details v-if="result.stderr">
          <summary>错误输出</summary>
          <pre>{{ result.stderr }}</pre>
        </details>
      </div>
    </div>
  </section>
</template>

<script setup lang="ts">
import { onMounted, reactive, ref } from 'vue';
import { ElMessage } from 'element-plus';
import { CircleCheck, Refresh, VideoPlay as Play, Warning } from '@element-plus/icons-vue';
import type { QaAppScanResult, QaAppScanStatus } from '@yan-zhi/shared';
import { api } from '../../api/client';

const emit = defineEmits<{ (event: 'open-security'): void }>();
const status = ref<QaAppScanStatus | null>(null);
const running = ref(false);
const result = ref<QaAppScanResult | null>(null);
const form = reactive({
  targetUrl: '',
  template: 'quick',
  baseScanPath: '',
  reportType: 'Html',
  confirmed: false,
});

async function loadStatus(): Promise<void> {
  const res = await api.get<QaAppScanStatus>('/plugin/qa-mode/appscan/status');
  if ('error' in res) {
    status.value = {
      available: false,
      platform: '',
      templates: {},
      message: String(res.error),
    };
    return;
  }
  status.value = res.data;
}

async function run(): Promise<void> {
  if (running.value) return;
  if (!/^https?:\/\//i.test(form.targetUrl.trim())) {
    ElMessage.warning('请输入 http:// 或 https:// 开头的目标 URL');
    return;
  }
  if (!form.confirmed) {
    ElMessage.warning('请先确认已获得目标书面授权');
    return;
  }
  running.value = true;
  result.value = null;
  try {
    const res = await api.post<QaAppScanResult>('/plugin/qa-mode/appscan/run', {
      targetUrl: form.targetUrl.trim(),
      template: form.template,
      baseScanPath: form.baseScanPath.trim() || undefined,
      reportType: form.reportType,
      confirmed: form.confirmed,
    });
    if ('error' in res) {
      ElMessage.error(String(res.error));
      return;
    }
    result.value = res.data;
  } finally {
    running.value = false;
  }
}

onMounted(() => {
  void loadStatus();
});
</script>

<style scoped>
.qa-feature-panel { height: 100%; min-height: 0; overflow-y: auto; padding: 18px 20px 28px; background: var(--color-bg, #f6f7f9); color: var(--color-text, #1f2933); }
.qa-feature-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; margin-bottom: 14px; }
.qa-feature-eyebrow { display: block; margin-bottom: 3px; color: var(--color-text-secondary, #667085); font-size: 11px; }
.qa-feature-head h2 { margin: 0; font-size: 18px; }
.qa-appscan-head-side { display: flex; align-items: center; gap: 7px; }
.qa-appscan-native { padding: 6px 9px; color: #0f766e; background: var(--color-surface, #fff); border: 1px solid var(--color-border, #d9dee5); border-radius: 6px; cursor: pointer; font-size: 11px; }
.qa-appscan-state { display: inline-flex; align-items: center; gap: 5px; padding: 5px 9px; color: #b45309; background: #fffbeb; border-radius: 6px; font-size: 12px; }
.qa-appscan-state.available { color: #047857; background: #ecfdf5; }
.qa-appscan-card { max-width: 960px; padding: 14px; border: 1px solid var(--color-border, #d9dee5); border-radius: 8px; background: var(--color-surface, #fff); }
.qa-appscan-status { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 9px 10px; color: var(--color-text-secondary, #667085); background: var(--color-surface-sunken, #f8fafc); border-radius: 6px; font-size: 12px; }
.qa-appscan-status button { display: inline-flex; align-items: center; justify-content: center; width: 28px; height: 28px; color: inherit; background: transparent; border: 0; cursor: pointer; }
.qa-appscan-path { margin-top: 6px; overflow-wrap: anywhere; color: var(--color-text-secondary, #667085); font: 11px/1.5 ui-monospace, SFMono-Regular, Menlo, monospace; }
.qa-appscan-note { margin: 9px 0 0; color: var(--color-text-secondary, #667085); font-size: 11px; line-height: 1.55; }
.qa-appscan-form { display: flex; flex-direction: column; gap: 12px; margin-top: 14px; }
.qa-appscan-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
.qa-appscan-grid label { display: flex; flex-direction: column; gap: 4px; color: var(--color-text-secondary, #667085); font-size: 11px; }
.qa-appscan-wide { grid-column: 1 / -1; }
.qa-appscan-grid input { padding: 7px 9px; }
.qa-appscan-confirm { display: flex; align-items: center; gap: 7px; color: var(--color-text-secondary, #667085); font-size: 12px; }
.qa-appscan-run { align-self: flex-start; }
.qa-appscan-result { margin-top: 14px; padding: 11px; border: 1px solid #a7f3d0; border-radius: 7px; background: #ecfdf5; }
.qa-appscan-result.failed { border-color: #fecdd3; background: #fff1f2; }
.qa-appscan-result-head { display: flex; justify-content: space-between; gap: 10px; margin-bottom: 7px; font-size: 12px; }
.qa-appscan-artifacts { display: flex; flex-direction: column; gap: 3px; margin-bottom: 8px; overflow-wrap: anywhere; font-size: 11px; }
.qa-appscan-result details { margin-top: 6px; }
.qa-appscan-result summary { cursor: pointer; font-size: 11px; }
.qa-appscan-result pre { max-height: 300px; overflow: auto; margin: 6px 0 0; padding: 8px; white-space: pre-wrap; overflow-wrap: anywhere; background: rgba(255,255,255,.7); border-radius: 5px; font: 11px/1.5 ui-monospace, SFMono-Regular, Menlo, monospace; }
@media (max-width: 780px) {
  .qa-feature-panel { padding: 14px 12px 24px; }
  .qa-feature-head { flex-direction: column; }
  .qa-appscan-head-side { flex-wrap: wrap; }
  .qa-appscan-grid { grid-template-columns: 1fr; }
  .qa-appscan-wide { grid-column: auto; }
  .qa-appscan-run { width: 100%; }
}
</style>
