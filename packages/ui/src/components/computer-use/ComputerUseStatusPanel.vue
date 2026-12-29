<template>
  <section class="cu-status-panel" aria-live="polite">
    <header class="cu-status-head">
      <div>
        <h3>电脑操作后端</h3>
        <p v-if="snapshot">当前选择 {{ choiceLabel(snapshot.choice) }} · 已选 {{ backendLabel(snapshot.selected || snapshot.activeBackend) }}</p>
        <p v-else>读取执行后端、驱动版本与回退原因</p>
      </div>
      <button type="button" class="cu-status-refresh" :disabled="loading" @click="load">
        <el-icon :class="{ 'is-loading': loading }"><Refresh /></el-icon>
        {{ loading ? '诊断中…' : '重新诊断' }}
      </button>
    </header>

    <div class="cu-voice" aria-live="polite">
      <div class="cu-voice-head">
        <div>
          <strong>语音电脑操控</strong>
          <span class="cu-voice-state" :class="{ 'is-on': voiceStatus?.enabled }">
            {{ voiceStatus?.enabled ? '服务已就绪' : '服务不可用' }}
          </span>
        </div>
        <button
          v-if="voiceStatus?.active"
          type="button"
          class="cu-status-refresh cu-voice-stop"
          :disabled="voiceStopping"
          @click="stopVoiceTask"
        >
          {{ voiceStopping ? '停止中…' : '停止当前语音任务' }}
        </button>
      </div>
      <p class="cu-voice-hint">
        桌面入口由 <code>YZ_VOICE_CONTROL=shadow / on</code> 开启，默认快捷键 Ctrl+Alt+G；Drive 还需在插件配置中设置
        <code>voiceAllowDrive=true</code>。
      </p>
      <div v-if="voiceStatus?.active" class="cu-voice-task">
        <div class="cu-voice-task-main">
          <strong>{{ voiceModeLabel(voiceStatus.active.mode) }}</strong>
          <span>{{ voiceTaskStatusLabel(voiceStatus.active.status) }}</span>
          <span v-if="voiceStatus.active.target?.title" class="cu-voice-target">
            {{ voiceStatus.active.target.title }}
          </span>
        </div>
        <p v-if="voiceStatus.active.transcript">“{{ voiceStatus.active.transcript }}”</p>
        <p v-if="voiceStatus.active.currentStep" class="cu-voice-step">{{ voiceStatus.active.currentStep }}</p>
        <p v-if="voiceStatus.active.confirmation?.title" class="cu-voice-confirm">
          等待确认：{{ voiceStatus.active.confirmation.title }}
        </p>
      </div>
      <div v-else class="cu-voice-empty">当前没有活动语音任务</div>
      <div v-if="voiceError" class="cu-status-error cu-voice-error">
        <strong>无法读取语音操控状态</strong>
        <span>{{ voiceError }}</span>
      </div>
    </div>

    <div v-if="error" class="cu-status-error">
      <strong>无法读取后端状态</strong>
      <span>{{ error }}</span>
    </div>

    <div v-if="snapshot" class="cu-status-summary">
      <div>
        <span>当前选择</span>
        <strong>{{ choiceLabel(snapshot.choice) }}</strong>
      </div>
      <div>
        <span>实际后端</span>
        <strong>{{ backendLabel(snapshot.selected || snapshot.activeBackend) }}</strong>
      </div>
      <div>
        <span>前台升级</span>
        <strong>{{ escalationLabel }}</strong>
      </div>
    </div>

    <div v-if="snapshot?.fallbackReason" class="cu-fallback">
      <el-icon><WarningFilled /></el-icon>
      <div>
        <strong>发生回退</strong>
        <code>{{ snapshot.fallbackReason }}</code>
      </div>
    </div>

    <div v-if="snapshot?.backends?.length" class="cu-backends">
      <div v-for="backend in snapshot.backends" :key="backend.backend" class="cu-backend-row">
        <div class="cu-backend-main">
          <strong>{{ backendLabel(backend.backend) }}</strong>
          <span class="cu-available" :class="{ 'is-on': backend.available }">{{ backend.available ? '可用' : '不可用' }}</span>
          <span v-if="backend.driverVersion" class="cu-version">驱动 {{ backend.driverVersion }}</span>
          <span v-if="backend.contractVersion" class="cu-version">契约 {{ backend.contractVersion }}</span>
        </div>
        <div v-if="backend.capabilities?.length" class="cu-tags">
          <span v-for="capability in backend.capabilities" :key="capability">{{ capability }}</span>
        </div>
        <ul v-if="backend.limitations?.length" class="cu-limits">
          <li v-for="limitation in backend.limitations" :key="limitation">{{ limitation }}</li>
        </ul>
        <code v-if="backend.reason" class="cu-reason">{{ backend.reason }}</code>
      </div>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { Refresh, WarningFilled } from '@element-plus/icons-vue';
import {
  getComputerBackendStatus,
  getVoiceControlStatus,
  stopVoiceControlTask,
  type ComputerBackendStatusSnapshot,
  type VoiceControlStatusSnapshot,
} from './computer-use-api';

const snapshot = ref<ComputerBackendStatusSnapshot | null>(null);
const voiceStatus = ref<VoiceControlStatusSnapshot | null>(null);
const loading = ref(false);
const error = ref('');
const voiceStopping = ref(false);
const voiceError = ref('');

const escalationLabel = computed(() => {
  const policy = snapshot.value?.escalationPolicy;
  if (!policy || policy.mode === 'never') return '关闭';
  return policy.effects?.length ? policy.effects.join(' / ') : '仅低风险动作';
});

function choiceLabel(value?: string): string {
  if (value === 'auto') return '自动选择';
  if (value === 'cua-driver') return 'Cua Driver';
  if (value === 'native') return '原生后端';
  return value || '未知';
}

function backendLabel(value?: string): string {
  if (value === 'cua-driver' || value === 'cua') return 'Cua Driver';
  if (value === 'native') return '原生后端';
  if (value === 'none') return '无可用后端';
  return value || '未选择';
}

function voiceModeLabel(value?: string): string {
  if (value === 'guide') return '指南 · 只标不点';
  if (value === 'dry-run') return '预演 · 不会执行';
  if (value === 'background') return '后台 · 自动执行';
  if (value === 'drive') return '接管 · 前台执行';
  return value || '语音任务';
}

function voiceTaskStatusLabel(value?: string): string {
  const labels: Record<string, string> = {
    observing: '正在观察',
    planning: '正在规划',
    acting: '正在执行',
    'awaiting-confirm': '等待确认',
    completed: '已完成',
    'completed-unknown': '完成状态未知',
    stopped: '已停止',
    failed: '失败',
  };
  return labels[String(value || '')] || value || '未知状态';
}

async function stopVoiceTask(): Promise<void> {
  const taskId = voiceStatus.value?.active?.id;
  if (!taskId || voiceStopping.value) return;
  voiceStopping.value = true;
  voiceError.value = '';
  try {
    await stopVoiceControlTask(taskId);
    if (voiceStatus.value) voiceStatus.value = { ...voiceStatus.value, active: null };
  } catch (reason) {
    voiceError.value = reason instanceof Error ? reason.message : String(reason || '停止失败');
  } finally {
    voiceStopping.value = false;
  }
}

async function load(): Promise<void> {
  if (loading.value) return;
  loading.value = true;
  error.value = '';
  voiceError.value = '';
  const [backendResult, voiceResult] = await Promise.allSettled([
    getComputerBackendStatus(),
    getVoiceControlStatus(),
  ]);
  if (backendResult.status === 'fulfilled') {
    snapshot.value = backendResult.value;
  } else {
    snapshot.value = null;
    const reason = backendResult.reason;
    error.value = reason instanceof Error ? reason.message : String(reason || '诊断失败');
  }
  if (voiceResult.status === 'fulfilled') {
    voiceStatus.value = voiceResult.value;
  } else {
    voiceStatus.value = null;
    const reason = voiceResult.reason;
    voiceError.value = reason instanceof Error ? reason.message : String(reason || '语音状态读取失败');
  }
  loading.value = false;
}

onMounted(load);
</script>

<style scoped>
.cu-status-panel {
  min-width: 0;
  margin-bottom: 14px;
  border: 1px solid var(--color-border);
  border-radius: 8px;
  background: color-mix(in srgb, var(--color-bg) 96%, var(--color-primary));
}
.cu-status-head,
.cu-status-summary,
.cu-backend-main,
.cu-tags,
.cu-status-refresh,
.cu-fallback > div {
  display: flex;
  align-items: center;
}
.cu-status-head {
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
  padding: 11px 12px;
  border-bottom: 1px solid var(--color-border);
}
.cu-status-head h3 { margin: 0; font-size: 13px; letter-spacing: 0; }
.cu-status-head p { margin: 3px 0 0; color: var(--color-text-secondary); font-size: 11px; }
.cu-voice {
  display: grid;
  gap: 7px;
  padding: 11px 12px;
  border-bottom: 1px solid var(--color-border);
  background: color-mix(in srgb, var(--color-primary) 3%, transparent);
}
.cu-voice-head,
.cu-voice-head > div,
.cu-voice-task-main {
  display: flex;
  align-items: center;
  gap: 7px;
  flex-wrap: wrap;
  justify-content: space-between;
  min-width: 0;
}
.cu-voice-head > div { justify-content: flex-start; }
.cu-voice-head strong { font-size: 12px; }
.cu-voice-state {
  border-radius: 999px;
  padding: 2px 6px;
  color: #b42318;
  background: color-mix(in srgb, #dc2626 8%, transparent);
  font-size: 10px;
}
.cu-voice-state.is-on { color: #067647; background: color-mix(in srgb, #16a34a 9%, transparent); }
.cu-voice-hint,
.cu-voice-task p,
.cu-voice-empty {
  margin: 0;
  color: var(--color-text-secondary);
  font-size: 11px;
  line-height: 1.45;
  overflow-wrap: anywhere;
}
.cu-voice-hint code { color: var(--color-text); }
.cu-voice-task {
  display: grid;
  gap: 4px;
  padding: 8px 9px;
  border: 1px solid var(--color-border);
  border-radius: 6px;
  background: var(--color-bg);
}
.cu-voice-task-main strong { font-size: 12px; }
.cu-voice-task-main span { color: var(--color-text-secondary); font-size: 10px; }
.cu-voice-target { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 100%; }
.cu-voice-step { color: var(--color-text) !important; }
.cu-voice-confirm { color: #9a5b00 !important; font-weight: 600; }
.cu-voice-error { margin: 0 -12px -11px; border-top: 1px solid var(--color-border); }
.cu-status-refresh {
  gap: 5px;
  min-height: 28px;
  border: 1px solid var(--color-border);
  border-radius: 6px;
  padding: 4px 9px;
  color: var(--color-text);
  background: var(--color-bg);
  font: inherit;
  font-size: 11px;
  cursor: pointer;
}
.cu-status-refresh:focus-visible { outline: 2px solid var(--color-primary); outline-offset: 2px; }
.cu-status-refresh:disabled { opacity: .6; cursor: default; }
.cu-status-error {
  display: grid;
  gap: 2px;
  padding: 10px 12px;
  color: #b42318;
  background: color-mix(in srgb, #dc2626 6%, transparent);
  font-size: 11px;
}
.cu-status-summary {
  gap: 18px;
  flex-wrap: wrap;
  padding: 10px 12px;
  border-bottom: 1px solid var(--color-border);
}
.cu-status-summary > div { display: grid; gap: 2px; min-width: 100px; }
.cu-status-summary span { color: var(--color-text-secondary); font-size: 10px; }
.cu-status-summary strong { font-size: 12px; }
.cu-fallback {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 9px 12px;
  border-bottom: 1px solid var(--color-border);
  color: #9a5b00;
  background: color-mix(in srgb, #d97706 7%, transparent);
}
.cu-fallback > div { gap: 7px; flex-wrap: wrap; min-width: 0; }
.cu-fallback strong { font-size: 11px; }
.cu-fallback code { color: inherit; overflow-wrap: anywhere; }
.cu-backends { display: grid; }
.cu-backend-row {
  display: grid;
  gap: 7px;
  min-width: 0;
  padding: 10px 12px;
  border-bottom: 1px solid var(--color-border);
}
.cu-backend-row:last-child { border-bottom: 0; }
.cu-backend-main { gap: 7px; flex-wrap: wrap; min-width: 0; }
.cu-backend-main strong { font-size: 12px; }
.cu-available,
.cu-version,
.cu-tags span {
  border-radius: 999px;
  padding: 2px 6px;
  font-size: 10px;
  color: #b42318;
  background: color-mix(in srgb, #dc2626 8%, transparent);
}
.cu-available.is-on { color: #067647; background: color-mix(in srgb, #16a34a 9%, transparent); }
.cu-version { color: var(--color-text-secondary); background: var(--color-fill-2, color-mix(in srgb, var(--color-text) 6%, transparent)); }
.cu-tags { gap: 5px; flex-wrap: wrap; }
.cu-tags span { color: var(--color-text-secondary); background: color-mix(in srgb, var(--color-primary) 7%, transparent); }
.cu-limits {
  display: grid;
  gap: 2px;
  margin: 0;
  padding-left: 16px;
  color: var(--color-text-secondary);
  font-size: 10px;
}
.cu-reason { color: var(--color-text-secondary); overflow-wrap: anywhere; }
@media (max-width: 640px) {
  .cu-status-head,
  .cu-status-summary,
  .cu-backend-row { padding-left: 10px; padding-right: 10px; }
  .cu-status-summary { gap: 10px; }
  .cu-status-summary > div { min-width: 88px; }
}
</style>
