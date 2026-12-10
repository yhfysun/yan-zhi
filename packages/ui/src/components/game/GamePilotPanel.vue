<template>
  <div class="gp-panel">
    <div class="gp-head">
      <strong>AI 试玩员</strong>
      <span class="gp-phase" :class="`is-${phase}`">{{ phaseLabel }}</span>
      <span class="gp-spacer" />
      <el-button size="small" text @click="expanded = !expanded">{{ expanded ? '收起' : '展开' }}</el-button>
    </div>

    <div v-show="expanded" class="gp-body">
      <!-- 运行前：一页完成必要信息 -->
      <div class="gp-row">
        <el-input
          v-model="goal"
          size="small"
          placeholder="本次目标，例如：完成新手教程"
          :disabled="active"
        />
      </div>
      <div class="gp-row gp-row-inline">
        <el-radio-group v-model="mode" size="small" :disabled="active">
          <el-radio-button value="adaptive">自适应思考</el-radio-button>
          <el-radio-button value="instant">即时动作</el-radio-button>
        </el-radio-group>
        <el-select v-model="inference" size="small" style="width: 140px" :disabled="active">
          <el-option label="确定性脚本" value="scripted" />
          <el-option label="Mock" value="mock" />
          <el-option label="Lumine 服务" value="lumine-http" />
        </el-select>
        <el-button size="small" :loading="loadingWindows" :disabled="active" @click="loadWindows">刷新窗口</el-button>
      </div>
      <div v-if="inference === 'lumine-http'" class="gp-row gp-row-inline">
        <el-input v-model="baseUrl" size="small" placeholder="推理地址，如 http://127.0.0.1:8000" :disabled="active" />
        <el-input v-model="token" size="small" placeholder="访问令牌（可空）" :disabled="active" />
      </div>
      <div class="gp-row gp-row-inline">
        <el-select v-model="hwnd" size="small" style="width: 260px" placeholder="选择目标游戏窗口" :disabled="active">
          <el-option
            v-for="w in windows"
            :key="w.hwnd"
            :label="`${w.title}（${w.pid}）`"
            :value="w.hwnd"
          />
        </el-select>
        <el-button size="small" type="primary" :loading="busy === 'preflight'" :disabled="active || !hwnd || !goal" @click="runPreflight">
          预检
        </el-button>
      </div>

      <!-- 预检报告 -->
      <div v-if="report" class="gp-report">
        <div v-for="(b, i) in report.blockers" :key="`b${i}`" class="gp-line is-blocker">阻断：{{ b }}</div>
        <div v-for="(w, i) in report.warnings" :key="`w${i}`" class="gp-line is-warning">提示：{{ w }}</div>
        <div class="gp-line">
          采集耗时 {{ report.captureProbeMs ?? '—' }}ms · 留给推理 {{ report.remainingForInferenceMs ?? '—' }}ms · 推理后端
          {{ report.inference.kind }}（{{ report.inference.healthy ? '健康' : '不可用' }}）
        </div>
      </div>

      <!-- 运行中控制条：只保留一条紧凑信息 -->
      <div v-if="session" class="gp-bar">
        <span class="gp-bar-item">目标：{{ session.goal }}</span>
        <span v-if="session.record.lastThought" class="gp-bar-item gp-thought">{{ session.record.lastThought }}</span>
        <span class="gp-bar-item">
          端到端 P50 {{ session.record.endToEnd?.p50 ?? '—' }}ms / P95 {{ session.record.endToEnd?.p95 ?? '—' }}ms
        </span>
        <span class="gp-spacer" />
        <el-button v-if="phase === 'ready' || phase === 'paused'" size="small" type="primary" :loading="busy === 'start'" @click="start">
          {{ phase === 'paused' ? '继续' : '启动（5 秒倒计时）' }}
        </el-button>
        <el-button v-if="phase === 'running'" size="small" @click="pause">暂停</el-button>
        <el-button v-if="phase === 'running'" size="small" type="warning" @click="takeover">接管</el-button>
        <el-button v-if="phase === 'user_takeover'" size="small" @click="returnControl">归还</el-button>
        <el-button v-if="active" size="small" type="danger" @click="stop">停止</el-button>
        <el-button size="small" type="danger" plain @click="panic">急停</el-button>
      </div>

      <!-- 运行后摘要 -->
      <div v-if="session && (phase === 'ended' || phase === 'failed')" class="gp-summary">
        <div>步数 {{ session.record.steps }} · 丢弃 {{ session.record.droppedSteps }} · 超预算 {{ session.record.overBudgetSteps }}</div>
        <div>焦点丢失 {{ session.record.focusLossCount }} 次 · 停止原因 {{ stopReasonLabel }}</div>
        <div v-if="session.record.evidenceId">已写回 QA 证据：{{ session.record.evidenceId }}</div>
        <div v-if="session.error" class="gp-line is-blocker">{{ session.error }}</div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { ElMessage } from 'element-plus';
import { api } from '../../api/client';

const props = defineProps<{ projectId: string; revision: number }>();

interface GameWindowItem { hwnd: number; title: string; pid: number }
interface LatencyStats { n: number; p50: number; p95: number; max: number; mean: number }
interface SessionView {
  id: string;
  phase: string;
  goal: string;
  error: string | null;
  record: {
    steps: number;
    droppedSteps: number;
    overBudgetSteps: number;
    focusLossCount: number;
    stopReason: string | null;
    lastThought: string;
    evidenceId: string | null;
    endToEnd: LatencyStats | null;
  };
}
interface PreflightReport {
  ok: boolean;
  blockers: string[];
  warnings: string[];
  captureProbeMs: number | null;
  remainingForInferenceMs: number | null;
  inference: { kind: string; healthy: boolean; detail?: string };
}

const PHASE_LABEL: Record<string, string> = {
  created: '未准备',
  preflight: '预检中',
  ready: '就绪',
  arming: '倒计时',
  running: '运行中',
  paused: '已暂停',
  user_takeover: '用户接管',
  stopping: '停止中',
  ended: '已结束',
  failed: '失败',
};

const STOP_REASON_LABEL: Record<string, string> = {
  user_stop: '用户停止',
  panic: '急停',
  focus_lost: '窗口失焦',
  window_lost: '窗口丢失',
  infer_timeout: '推理超时',
  infer_error: '推理异常',
  budget_exceeded: '连续超预算',
  goal_done: '目标完成',
  stuck: '模型自评卡住',
  channel_lost: '输入通道断开',
  error: '异常',
};

const expanded = ref(false);
const goal = ref('');
const mode = ref<'adaptive' | 'instant'>('adaptive');
const inference = ref<'scripted' | 'mock' | 'lumine-http'>('scripted');
const baseUrl = ref('');
const token = ref('');
const windows = ref<GameWindowItem[]>([]);
const hwnd = ref<number | null>(null);
const session = ref<SessionView | null>(null);
const report = ref<PreflightReport | null>(null);
const busy = ref('');
const loadingWindows = ref(false);
let pollTimer: ReturnType<typeof setInterval> | null = null;

const phase = computed(() => session.value?.phase ?? 'created');
const phaseLabel = computed(() => PHASE_LABEL[phase.value] ?? phase.value);
const stopReasonLabel = computed(() => {
  const reason = session.value?.record.stopReason;
  return reason ? STOP_REASON_LABEL[reason] ?? reason : '—';
});
/** 会话仍在进行中：表单锁定，只留控制条 */
const active = computed(() => ['preflight', 'arming', 'running', 'user_takeover', 'stopping'].includes(phase.value));

function apiError(result: unknown): string {
  const row = result as { error?: { message?: string } | string; data?: { error?: { message?: string } } };
  if (typeof row?.error === 'string') return row.error;
  return String(row?.data?.error?.message || row?.error?.message || '');
}

async function loadWindows(): Promise<void> {
  loadingWindows.value = true;
  try {
    const result = await api.get<{ windows: GameWindowItem[]; foregroundHwnd: number }>('/plugin/game-pilot/windows');
    if ('data' in result && result.data) {
      windows.value = result.data.windows || [];
      if (hwnd.value == null && result.data.foregroundHwnd) hwnd.value = result.data.foregroundHwnd;
    } else {
      ElMessage.error(apiError(result) || '读取窗口列表失败');
    }
  } finally {
    loadingWindows.value = false;
  }
}

async function runPreflight(): Promise<void> {
  if (!goal.value.trim() || hwnd.value == null) return;
  busy.value = 'preflight';
  try {
    const created = await api.post<{ session: SessionView }>('/plugin/game-pilot/sessions', {
      goal: goal.value.trim(),
      mode: mode.value,
      inference: inference.value,
      projectId: props.projectId,
      revision: props.revision,
      ...(inference.value === 'lumine-http' ? { lumine: { baseUrl: baseUrl.value.trim(), token: token.value.trim() || undefined } } : {}),
    });
    if (!('data' in created) || !created.data) {
      ElMessage.error(apiError(created) || '创建会话失败');
      return;
    }
    session.value = created.data.session;
    const result = await api.post<{ report: PreflightReport; session: SessionView }>(
      `/plugin/game-pilot/sessions/${session.value.id}/preflight`,
      { hwnd: hwnd.value },
    );
    if ('data' in result && result.data) {
      report.value = result.data.report;
      session.value = result.data.session;
      if (result.data.report.ok) ElMessage.success('预检通过，可以启动');
      else ElMessage.error(result.data.report.blockers[0] || '预检未通过');
    } else {
      ElMessage.error(apiError(result) || '预检失败');
    }
  } finally {
    busy.value = '';
  }
}

async function callSession(path: string, label: string): Promise<void> {
  if (!session.value) return;
  busy.value = path;
  try {
    const result = await api.post<{ session: SessionView }>(`/plugin/game-pilot/sessions/${session.value.id}${path}`, {});
    if ('data' in result && result.data) {
      session.value = result.data.session;
    } else {
      ElMessage.error(apiError(result) || `${label}失败`);
    }
  } finally {
    busy.value = '';
  }
}

const start = (): Promise<void> => callSession('/start', '启动');
const pause = (): Promise<void> => callSession('/pause', '暂停');
const takeover = (): Promise<void> => callSession('/takeover', '接管');
const returnControl = (): Promise<void> => callSession('/return', '归还');
const stop = (): Promise<void> => callSession('/stop', '停止');

async function panic(): Promise<void> {
  const result = await api.post<{ stopped: number }>('/plugin/game-pilot/panic', {});
  if ('data' in result && result.data) {
    ElMessage.warning(`已急停 ${result.data.stopped} 个会话并释放全部按键`);
    await refresh();
  } else {
    ElMessage.error(apiError(result) || '急停失败');
  }
}

async function refresh(): Promise<void> {
  if (!session.value) return;
  const result = await api.get<{ session: SessionView }>(`/plugin/game-pilot/sessions/${session.value.id}`);
  if ('data' in result && result.data) session.value = result.data.session;
}

function startPolling(): void {
  if (pollTimer) return;
  pollTimer = setInterval(() => { void refresh(); }, 1_000);
}

function stopPolling(): void {
  if (!pollTimer) return;
  clearInterval(pollTimer);
  pollTimer = null;
}

watch(active, (on) => { if (on) startPolling(); else stopPolling(); });
watch(expanded, (on) => { if (on && !windows.value.length) void loadWindows(); });
onBeforeUnmount(stopPolling);
</script>

<style scoped>
.gp-panel {
  border: 1px solid var(--el-border-color, #dcdfe6);
  border-radius: 6px;
  padding: 8px 10px;
  margin-top: 8px;
}
.gp-head {
  display: flex;
  align-items: center;
  gap: 8px;
}
.gp-spacer {
  flex: 1;
}
.gp-phase {
  font-size: 12px;
  padding: 1px 6px;
  border-radius: 10px;
  background: var(--el-fill-color-light, #f0f2f5);
}
.gp-phase.is-running { background: var(--el-color-success-light-9, #f0f9eb); }
.gp-phase.is-paused,
.gp-phase.is-user_takeover { background: var(--el-color-warning-light-9, #fdf6ec); }
.gp-phase.is-failed { background: var(--el-color-danger-light-9, #fef0f0); }
.gp-body {
  margin-top: 8px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.gp-row {
  display: flex;
  gap: 6px;
  align-items: center;
}
.gp-report,
.gp-summary {
  font-size: 12px;
  line-height: 1.6;
  background: var(--el-fill-color-lighter, #fafafa);
  border-radius: 4px;
  padding: 6px 8px;
}
.gp-line.is-blocker { color: var(--el-color-danger, #f56c6c); }
.gp-line.is-warning { color: var(--el-color-warning, #e6a23c); }
.gp-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  font-size: 12px;
  border-top: 1px solid var(--el-border-color-lighter, #ebeef5);
  padding-top: 6px;
}
.gp-bar-item { max-width: 100%; }
.gp-thought {
  color: var(--el-text-color-secondary, #909399);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  max-width: 280px;
}
</style>
