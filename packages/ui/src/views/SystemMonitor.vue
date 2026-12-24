<template>
  <div class="monitor-page">
    <header class="monitor-header">
      <button type="button" class="monitor-back" title="返回" aria-label="返回" @click="router.back()">
        <el-icon><ArrowLeft /></el-icon>
      </button>
      <div class="monitor-title">
        <h1>电脑资源监控</h1>
        <p>持续记录 CPU、内存与任务保护状态，用于回看卡顿发生的时间和触发原因。</p>
      </div>
      <div class="monitor-tools">
        <div class="monitor-range" role="group" aria-label="时间范围">
          <button
            v-for="item in ranges"
            :key="item.value"
            type="button"
            :class="{ active: range === item.value }"
            @click="selectRange(item.value)"
          >{{ item.label }}</button>
        </div>
        <el-button circle :loading="loading" title="刷新" aria-label="刷新" @click="load">
          <el-icon><Refresh /></el-icon>
        </el-button>
      </div>
    </header>

    <div v-if="error" class="monitor-error">
      <el-icon><Warning /></el-icon>
      <span>{{ error }}</span>
      <el-button size="small" @click="load">重试</el-button>
    </div>

    <template v-if="current && history">
      <section class="monitor-status-band" :class="`is-${current.level}`">
        <div class="monitor-live-mark">
          <span class="monitor-dot"></span>
          <div>
            <strong>{{ levelText(current.level) }}</strong>
            <small>{{ modeText }}</small>
          </div>
        </div>
        <div class="monitor-metric">
          <span>CPU 当前</span>
          <strong>{{ current.cpuPct.toFixed(0) }}%</strong>
          <small>峰值 {{ history.stats.maxCpuPct.toFixed(0) }}%</small>
        </div>
        <div class="monitor-metric">
          <span>内存当前</span>
          <strong>{{ (current.memoryUsedRatio * 100).toFixed(0) }}%</strong>
          <small>峰值 {{ (history.stats.maxMemoryUsedRatio * 100).toFixed(0) }}%</small>
        </div>
        <div class="monitor-metric">
          <span>压力暂停任务</span>
          <strong>{{ current.autoPausedTaskCount }}</strong>
          <small>当前用户任务</small>
        </div>
        <div class="monitor-metric">
          <span>每步落盘</span>
          <strong>{{ current.checkpointEveryStep ? '已开启' : '未开启' }}</strong>
          <small>采样 {{ history.stats.sampleCount }} 次</small>
        </div>
      </section>

      <section class="monitor-panel monitor-chart-panel">
        <div class="monitor-panel-head">
          <div>
            <h2>CPU 与内存趋势</h2>
            <p>{{ rangeLabel }} · 每 {{ bucketLabel }} 聚合一个点</p>
          </div>
          <div class="monitor-thresholds">
            <span>Warn：内存可用 &lt; {{ percent(current.thresholds.warnMemFreeRatio) }} / CPU ≥ {{ current.thresholds.warnCpuPct }}%</span>
            <span>Critical：内存可用 &lt; {{ percent(current.thresholds.criticalMemFreeRatio) }} / CPU ≥ {{ current.thresholds.criticalCpuPct }}%</span>
          </div>
        </div>
        <div v-if="history.points.length" class="monitor-chart-wrap">
          <DataChart :spec="chartSpec" :data="chartData" @point-click="onChartPointClick" />
        </div>
        <div v-else class="monitor-empty">
          <el-icon :size="28"><TrendCharts /></el-icon>
          <strong>还没有历史采样</strong>
          <span>后台资源哨兵继续运行几秒后，这里会自动出现曲线。</span>
        </div>

        <div class="monitor-actor-panel">
          <div v-if="selectedMoment === null" class="monitor-actor-hint">
            点击曲线上的任意点，或下方时间线事件，查看当时最忙的进程。
          </div>
          <div v-else-if="actorLoading" class="monitor-actor-hint">
            正在查找 {{ formatDateTime(selectedMoment) }} 附近的进程快照…
          </div>
          <div v-else-if="actorError" class="monitor-actor-hint is-error">
            {{ actorError }}
          </div>
          <template v-else-if="actorResult?.snapshot">
            <div class="monitor-actor-head">
              <div>
                <strong>当时最忙的进程</strong>
                <span>
                  快照 {{ formatDateTime(actorResult.snapshot.sampledAt) }}
                  · 距所选时刻 {{ formatDistance(actorResult.distanceMs) }}
                  · 系统 CPU {{ actorResult.snapshot.systemCpuPct.toFixed(0) }}%
                  · 内存 {{ (actorResult.snapshot.memoryUsedRatio * 100).toFixed(0) }}%
                </span>
              </div>
              <span class="monitor-level-pill" :class="`is-${actorResult.snapshot.level}`">
                {{ levelText(actorResult.snapshot.level) }}
              </span>
            </div>
            <div v-if="actorResult.snapshot.processes.length" class="monitor-actor-table-wrap">
              <table class="monitor-table monitor-actor-table">
                <thead>
                  <tr>
                    <th>进程</th>
                    <th>PID</th>
                    <th>CPU</th>
                    <th>内存</th>
                  </tr>
                </thead>
                <tbody>
                  <tr v-for="proc in actorResult.snapshot.processes" :key="`${proc.pid}-${proc.name}`">
                    <td>
                      <span class="monitor-process-name">{{ proc.name }}</span>
                      <span v-if="proc.self" class="monitor-self-tag">言智主进程</span>
                    </td>
                    <td>{{ proc.pid }}</td>
                    <td>{{ proc.cpuPct.toFixed(1) }}%</td>
                    <td>{{ formatBytes(proc.memoryBytes) }}</td>
                  </tr>
                </tbody>
              </table>
            </div>
            <div v-else class="monitor-actor-hint">这份快照只有系统读数，尚未采到进程列表。</div>
          </template>
          <div v-else class="monitor-actor-hint">
            {{ formatDateTime(selectedMoment) }} 附近没有进程快照。后台正常时每分钟记录一次，资源偏紧时最多每 10 秒记录一次。
          </div>
        </div>
      </section>

      <div class="monitor-lower-grid">
        <section class="monitor-panel">
          <div class="monitor-panel-head compact">
            <div>
              <h2>状态变化时间线</h2>
              <p>只记录 normal / warn / critical 发生切换的时刻</p>
            </div>
          </div>
          <div v-if="history.events.length" class="monitor-events">
            <button
              v-for="event in history.events.slice(0, 20)"
              :key="event.sampledAt"
              type="button"
              class="monitor-event"
              :class="{ selected: selectedMoment === event.sampledAt }"
              @click="selectMoment(event.sampledAt)"
            >
              <span class="monitor-event-dot" :class="`is-${event.level}`"></span>
              <div class="monitor-event-main">
                <strong>{{ levelText(event.level) }}</strong>
                <span>CPU {{ event.cpuPct.toFixed(0) }}% · 内存 {{ (event.memoryUsedRatio * 100).toFixed(0) }}%</span>
              </div>
              <time>{{ formatDateTime(event.sampledAt) }}</time>
            </button>
          </div>
          <div v-else class="monitor-empty small">这个时间范围内没有档位变化。</div>
        </section>

        <section class="monitor-panel">
          <div class="monitor-panel-head compact">
            <div>
              <h2>最近采样</h2>
              <p>最新 {{ recentPoints.length }} 个聚合点</p>
            </div>
          </div>
          <div v-if="recentPoints.length" class="monitor-table-wrap">
            <table class="monitor-table">
              <thead>
                <tr>
                  <th>时间</th>
                  <th>CPU</th>
                  <th>内存</th>
                  <th>状态</th>
                  <th>暂停</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="point in recentPoints" :key="point.sampledAt">
                  <td>{{ formatTime(point.sampledAt) }}</td>
                  <td>{{ point.cpuPct.toFixed(0) }}%</td>
                  <td>{{ (point.memoryUsedRatio * 100).toFixed(0) }}%</td>
                  <td><span class="monitor-level-pill" :class="`is-${point.level}`">{{ levelText(point.level) }}</span></td>
                  <td>{{ point.pausedTaskCount }}</td>
                </tr>
              </tbody>
            </table>
          </div>
          <div v-else class="monitor-empty small">暂无采样点。</div>
        </section>
      </div>

      <p class="monitor-footnote">
        采样每 {{ current.sampleIntervalMs / 1000 }} 秒一次，历史默认保留 {{ history.retentionDays }} 天，过期自动清理。
        最后更新：{{ formatDateTime(current.updatedAt) }}。
      </p>
    </template>

    <div v-else-if="loading" class="monitor-loading">
      <el-icon class="is-loading" :size="26"><Loading /></el-icon>
      <span>正在读取监控历史…</span>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import { ArrowLeft, Loading, Refresh, TrendCharts, Warning } from '@element-plus/icons-vue';
import { api } from '../api/client';
import DataChart from '../components/chat/DataChart.vue';
import type { ChartData, ChartSpec } from '../components/chat/chart-spec';

type Level = 'normal' | 'warn' | 'critical';
type RangeValue = '15m' | '1h' | '6h' | '24h' | '7d';

type PressureCurrent = {
  level: Level;
  memFreeRatio: number;
  memoryUsedRatio: number;
  cpuPct: number;
  checkpointEveryStep: boolean;
  autoPauseActive: boolean;
  autoPausedTaskCount: number;
  sampleIntervalMs: number;
  updatedAt: number;
  thresholds: {
    warnMemFreeRatio: number;
    criticalMemFreeRatio: number;
    warnCpuPct: number;
    criticalCpuPct: number;
  };
};

type HistoryPoint = {
  sampledAt: number;
  cpuPct: number;
  maxCpuPct: number;
  memoryUsedRatio: number;
  maxMemoryUsedRatio: number;
  level: Level;
  checkpointEveryStep: boolean;
  autoPauseActive: boolean;
  pausedTaskCount: number;
};

type HistoryEvent = {
  sampledAt: number;
  level: Level;
  cpuPct: number;
  memoryUsedRatio: number;
  pausedTaskCount: number;
};

type PressureHistory = {
  range: RangeValue;
  from: number;
  to: number;
  bucketMs: number;
  retentionDays: number;
  points: HistoryPoint[];
  events: HistoryEvent[];
  stats: {
    sampleCount: number;
    avgCpuPct: number;
    maxCpuPct: number;
    avgMemoryUsedRatio: number;
    maxMemoryUsedRatio: number;
    criticalSamples: number;
    warnSamples: number;
  };
};

type ProcessActor = {
  pid: number;
  name: string;
  cpuPct: number;
  memoryBytes: number;
  self: boolean;
};

type ProcessActorResult = {
  snapshot: {
    sampledAt: number;
    level: Level;
    systemCpuPct: number;
    memoryUsedRatio: number;
    processes: ProcessActor[];
  };
  distanceMs: number;
};

const router = useRouter();
const ranges: Array<{ value: RangeValue; label: string }> = [
  { value: '15m', label: '15 分钟' },
  { value: '1h', label: '1 小时' },
  { value: '6h', label: '6 小时' },
  { value: '24h', label: '24 小时' },
  { value: '7d', label: '7 天' },
];
const range = ref<RangeValue>('1h');
const current = ref<PressureCurrent | null>(null);
const history = ref<PressureHistory | null>(null);
const loading = ref(false);
const error = ref('');
const selectedMoment = ref<number | null>(null);
const actorResult = ref<ProcessActorResult | null>(null);
const actorLoading = ref(false);
const actorError = ref('');
let refreshTimer: ReturnType<typeof setInterval> | null = null;
let loadingNow = false;
let actorRequestSeq = 0;

const rangeLabel = computed(() => ranges.find((r) => r.value === range.value)?.label || range.value);
const bucketLabel = computed(() => {
  const ms = history.value?.bucketMs || 0;
  if (ms >= 60_000) return `${Math.round(ms / 60_000)} 分钟`;
  return `${Math.max(1, Math.round(ms / 1000))} 秒`;
});
const recentPoints = computed(() => [...(history.value?.points || [])].slice(-12).reverse());

const chartSpec = computed<ChartSpec>(() => ({
  kind: 'area',
  dim: '时间',
  measure: '占用率',
  measures: ['CPU', '内存'],
  percent: true,
  title: 'CPU 与内存趋势',
}));

const chartData = computed<ChartData>(() => {
  const points = history.value?.points || [];
  return {
    series: ['CPU', '内存'],
    points: points.map((p) => ({
      key: formatAxisTime(p.sampledAt),
      values: [Number(p.cpuPct.toFixed(1)), Number((p.memoryUsedRatio * 100).toFixed(1))],
    })),
    total: points.length,
    dim: '时间',
    measure: '占用率',
    agg: 'avg',
  };
});

function levelText(level: Level): string {
  if (level === 'critical') return '资源保护中';
  if (level === 'warn') return '资源偏紧';
  return '运行正常';
}

function percent(v: number): string {
  return `${(v * 100).toFixed(0)}%`;
}

const modeText = computed(() => {
  const c = current.value;
  if (!c) return '';
  if (c.autoPauseActive) return '资源压力已达到自动暂停档位';
  if (c.checkpointEveryStep) return '正在每个任务执行边界写入检查点';
  return '资源正常，任务按正常事件落盘';
});

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

function formatTime(ts: number): string {
  const d = new Date(ts);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

function formatDateTime(ts: number): string {
  if (!ts) return '—';
  const d = new Date(ts);
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

function formatAxisTime(ts: number): string {
  const d = new Date(ts);
  if (range.value === '7d' || range.value === '24h') {
    return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function formatDistance(ms: number): string {
  if (ms < 1000) return `${Math.max(0, Math.round(ms))} 毫秒`;
  if (ms < 60_000) return `${Math.round(ms / 1000)} 秒`;
  return `${(ms / 60_000).toFixed(1)} 分钟`;
}

function formatBytes(bytes: number): string {
  const n = Math.max(0, Number(bytes) || 0);
  if (n >= 1024 ** 3) return `${(n / 1024 ** 3).toFixed(1)} GB`;
  if (n >= 1024 ** 2) return `${Math.round(n / 1024 ** 2)} MB`;
  return `${Math.round(n / 1024)} KB`;
}

async function selectMoment(ts: number) {
  selectedMoment.value = ts;
  actorResult.value = null;
  actorError.value = '';
  actorLoading.value = true;
  const seq = ++actorRequestSeq;
  try {
    const r = await api.get<ProcessActorResult | null>(
      `/system-admin/pressure/processes?at=${encodeURIComponent(ts)}&windowMs=90000`,
    );
    if (seq !== actorRequestSeq) return;
    if ('error' in r) {
      actorError.value = r.error || '读取进程快照失败';
      return;
    }
    actorResult.value = r.data;
  } catch (e: any) {
    if (seq === actorRequestSeq) actorError.value = `读取进程快照失败：${e?.message || e}`;
  } finally {
    if (seq === actorRequestSeq) actorLoading.value = false;
  }
}

function onChartPointClick(dataIndex: number) {
  const point = history.value?.points[dataIndex];
  if (point) void selectMoment(point.sampledAt);
}

async function load() {
  if (loadingNow) return;
  loadingNow = true;
  loading.value = true;
  try {
    const r = await api.get<{ current: PressureCurrent; history: PressureHistory }>(
      `/system-admin/pressure/history?range=${encodeURIComponent(range.value)}`,
    );
    if ('error' in r) {
      error.value = r.error || '读取监控历史失败';
      return;
    }
    current.value = r.data.current;
    history.value = r.data.history;
    error.value = '';
  } catch (e: any) {
    error.value = `读取监控历史失败：${e?.message || e}`;
  } finally {
    loadingNow = false;
    loading.value = false;
  }
}

function selectRange(next: RangeValue) {
  if (range.value === next) return;
  range.value = next;
  selectedMoment.value = null;
  actorResult.value = null;
  actorError.value = '';
  actorRequestSeq++;
  void load();
}

onMounted(() => {
  void load();
  refreshTimer = setInterval(() => { void load(); }, 5000);
});

onBeforeUnmount(() => {
  if (refreshTimer) {
    clearInterval(refreshTimer);
    refreshTimer = null;
  }
});
</script>

<style scoped>
.monitor-page {
  height: 100%;
  overflow: auto;
  padding: 20px 24px 32px;
  color: var(--color-text);
  background: var(--color-background, transparent);
}
.monitor-header { display: flex; align-items: flex-start; gap: 14px; margin-bottom: 18px; }
.monitor-back {
  width: 34px; height: 34px; flex: 0 0 auto; border-radius: 8px;
  border: 1px solid var(--color-border); background: var(--color-surface); color: var(--color-text-secondary);
  display: inline-flex; align-items: center; justify-content: center; cursor: pointer;
}
.monitor-back:hover { color: var(--color-text); }
.monitor-title { flex: 1 1 auto; min-width: 0; }
.monitor-title h1 { margin: 0 0 5px; font-size: 20px; font-weight: 700; letter-spacing: 0; }
.monitor-title p { margin: 0; font-size: 12.5px; line-height: 1.5; color: var(--color-text-secondary); }
.monitor-tools { display: flex; align-items: center; gap: 8px; flex: 0 0 auto; }
.monitor-range {
  display: inline-flex; padding: 3px; border-radius: 8px; gap: 2px;
  border: 1px solid var(--color-border); background: var(--color-surface);
}
.monitor-range button {
  height: 26px; padding: 0 10px; border: 0; border-radius: 6px; background: transparent;
  color: var(--color-text-secondary); font-size: 12px; cursor: pointer; white-space: nowrap;
}
.monitor-range button.active { background: var(--el-color-primary); color: #fff; font-weight: 600; }
.monitor-error {
  display: flex; align-items: center; gap: 8px; padding: 10px 12px; margin-bottom: 12px;
  border-radius: 8px; color: var(--el-color-danger); background: color-mix(in srgb, var(--el-color-danger) 10%, transparent);
  font-size: 12.5px;
}
.monitor-error span { flex: 1 1 auto; }
.monitor-status-band {
  display: grid; grid-template-columns: minmax(220px, 1.4fr) repeat(4, minmax(110px, 1fr));
  align-items: stretch; border: 1px solid var(--color-border); border-radius: 8px;
  border-left: 3px solid #22c55e;
  background: var(--color-surface); margin-bottom: 14px; overflow: hidden;
}
.monitor-status-band.is-warn { border-left-color: #e6a23c; }
.monitor-status-band.is-critical { border-left-color: #ef4444; }
.monitor-live-mark { display: flex; align-items: center; gap: 10px; padding: 14px 16px; min-width: 0; }
.monitor-dot { width: 10px; height: 10px; border-radius: 50%; background: #22c55e; flex: 0 0 auto; }
.is-warn .monitor-dot { background: #e6a23c; }
.is-critical .monitor-dot { background: #ef4444; box-shadow: 0 0 0 4px rgba(239, 68, 68, .16); }
.monitor-live-mark > div { min-width: 0; }
.monitor-live-mark strong, .monitor-metric strong { display: block; font-size: 16px; font-variant-numeric: tabular-nums; }
.monitor-live-mark small, .monitor-metric small { display: block; margin-top: 3px; font-size: 11px; color: var(--color-text-secondary); }
.monitor-metric { padding: 13px 14px; border-left: 1px solid var(--color-border); min-width: 0; }
.monitor-metric > span { display: block; margin-bottom: 5px; font-size: 11px; color: var(--color-text-secondary); }
.monitor-panel {
  border: 1px solid var(--color-border); border-radius: 8px; background: var(--color-surface);
  min-width: 0; overflow: hidden;
}
.monitor-chart-panel { margin-bottom: 14px; }
.monitor-panel-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 16px; padding: 13px 16px; border-bottom: 1px solid var(--color-border); }
.monitor-panel-head.compact { min-height: 58px; }
.monitor-panel-head h2 { margin: 0 0 3px; font-size: 14px; font-weight: 650; }
.monitor-panel-head p { margin: 0; font-size: 11.5px; color: var(--color-text-secondary); }
.monitor-thresholds { display: flex; flex-direction: column; align-items: flex-end; gap: 3px; font-size: 11px; color: var(--color-text-secondary); text-align: right; }
.monitor-chart-wrap { height: 330px; padding: 8px 10px 4px; }
.monitor-actor-panel { border-top: 1px solid var(--color-border); padding: 12px 16px 14px; }
.monitor-actor-hint { font-size: 12px; line-height: 1.55; color: var(--color-text-secondary); }
.monitor-actor-hint.is-error { color: var(--el-color-danger); }
.monitor-actor-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; margin-bottom: 10px; }
.monitor-actor-head strong { display: block; margin-bottom: 3px; font-size: 13px; }
.monitor-actor-head span:not(.monitor-level-pill) { font-size: 11.5px; line-height: 1.5; color: var(--color-text-secondary); }
.monitor-actor-table-wrap { max-height: 260px; overflow: auto; border: 1px solid var(--color-border); border-radius: 7px; }
.monitor-actor-table th:first-child, .monitor-actor-table td:first-child { min-width: 190px; }
.monitor-process-name { font-weight: 600; }
.monitor-self-tag {
  display: inline-flex; align-items: center; height: 18px; margin-left: 7px; padding: 0 6px;
  border-radius: 999px; font-size: 10px; color: var(--el-color-primary);
  background: color-mix(in srgb, var(--el-color-primary) 10%, transparent);
}
.monitor-empty { height: 240px; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 7px; color: var(--color-text-secondary); font-size: 12px; }
.monitor-empty strong { font-size: 13px; color: var(--color-text); }
.monitor-empty.small { height: 150px; }
.monitor-lower-grid { display: grid; grid-template-columns: minmax(280px, .85fr) minmax(360px, 1.15fr); gap: 14px; }
.monitor-events { max-height: 330px; overflow: auto; padding: 6px 12px 10px; }
.monitor-event {
  width: 100%; display: flex; align-items: center; gap: 10px; padding: 9px 4px;
  border: 0; border-bottom: 1px solid var(--color-border); background: transparent;
  color: inherit; text-align: left; cursor: pointer;
}
.monitor-event:hover, .monitor-event.selected { background: color-mix(in srgb, var(--el-color-primary) 7%, transparent); }
.monitor-event.selected { box-shadow: inset 2px 0 0 var(--el-color-primary); }
.monitor-event:last-child { border-bottom: 0; }
.monitor-event-dot { width: 8px; height: 8px; border-radius: 50%; background: #22c55e; flex: 0 0 auto; }
.monitor-event-dot.is-warn { background: #e6a23c; }
.monitor-event-dot.is-critical { background: #ef4444; }
.monitor-event-main { flex: 1 1 auto; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
.monitor-event-main strong { font-size: 12.5px; }
.monitor-event-main span, .monitor-event time { font-size: 11px; color: var(--color-text-secondary); }
.monitor-event time { flex: 0 0 auto; font-variant-numeric: tabular-nums; }
.monitor-table-wrap { max-height: 330px; overflow: auto; }
.monitor-table { width: 100%; border-collapse: collapse; font-size: 12px; }
.monitor-table th { position: sticky; top: 0; z-index: 1; padding: 8px 10px; text-align: left; font-weight: 600; color: var(--color-text-secondary); background: var(--color-surface); border-bottom: 1px solid var(--color-border); }
.monitor-table td { padding: 8px 10px; border-bottom: 1px solid var(--color-border); font-variant-numeric: tabular-nums; }
.monitor-table tr:last-child td { border-bottom: 0; }
.monitor-level-pill { display: inline-flex; align-items: center; height: 20px; padding: 0 7px; border-radius: 999px; font-size: 10.5px; background: rgba(34, 197, 94, .12); color: #15803d; }
.monitor-level-pill.is-warn { background: rgba(230, 162, 60, .14); color: #b7791f; }
.monitor-level-pill.is-critical { background: rgba(239, 68, 68, .13); color: #dc2626; }
.monitor-footnote { margin: 12px 2px 0; font-size: 11px; color: var(--color-text-secondary); }
.monitor-loading { min-height: 280px; display: flex; align-items: center; justify-content: center; gap: 8px; color: var(--color-text-secondary); font-size: 13px; }
@media (max-width: 980px) {
  .monitor-page { padding: 16px; }
  .monitor-header { flex-wrap: wrap; }
  .monitor-tools { width: 100%; justify-content: space-between; }
  .monitor-status-band { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .monitor-live-mark { grid-column: 1 / -1; border-bottom: 1px solid var(--color-border); }
  .monitor-metric:nth-child(3) { border-left: 0; }
  .monitor-lower-grid { grid-template-columns: 1fr; }
  .monitor-thresholds { display: none; }
}
@media (max-width: 560px) {
  .monitor-range { overflow-x: auto; max-width: calc(100vw - 76px); }
  .monitor-status-band { grid-template-columns: 1fr 1fr; }
  .monitor-metric { border-top: 1px solid var(--color-border); }
  .monitor-chart-wrap { height: 280px; }
}
</style>
