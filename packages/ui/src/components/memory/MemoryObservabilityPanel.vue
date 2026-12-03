<template>
  <section class="settings-section observability-section">
    <header class="settings-heading">
      <div>
        <h3>运行观测</h3>
        <p>查看抽取队列、向量索引、召回质量与提示词缓存收益。</p>
      </div>
      <el-button :icon="RefreshCw" :loading="store.observabilityLoading" @click="load">刷新</el-button>
    </header>

    <div v-if="store.observabilityLoading && !data" class="observability-loading" aria-busy="true">
      <el-skeleton :rows="5" animated />
    </div>
    <div v-else-if="data" class="observability-grid">
      <article v-if="activeAlerts.length" class="alert-block">
        <div class="observe-title">
          <ShieldAlert :size="16" />
          <strong>治理告警</strong>
          <span>{{ data.alerts.firing.length }} 条触发</span>
        </div>
        <div class="alert-list">
          <div v-for="alert in activeAlerts" :key="alert.id" class="alert-row">
            <el-tag :type="alert.severity === 'page' ? 'danger' : 'warning'" size="small">
              {{ alert.severity === 'page' ? '立即处理' : '待跟进' }}
            </el-tag>
            <div>
              <strong>{{ alert.title }}</strong>
              <p>{{ alert.summary }} · {{ alert.threshold }}</p>
              <span>{{ alert.runbook }}</span>
            </div>
          </div>
        </div>
      </article>
      <article v-else class="alert-block alert-health">
        <div class="observe-title">
          <ShieldCheck :size="16" />
          <strong>治理告警</strong>
          <span>{{ data.alerts.rules.length }} 条规则正常</span>
        </div>
        <p>队列、索引、召回和缓存指标均在当前阈值内。</p>
      </article>

      <article class="observe-block">
        <div class="observe-title">
          <Workflow :size="16" />
          <strong>抽取队列</strong>
          <span>{{ data.queue.pending + data.queue.running }} 个活跃</span>
        </div>
        <div class="metric-row">
          <span><b>{{ data.queue.pending }}</b>待执行</span>
          <span><b>{{ data.queue.running }}</b>运行中</span>
          <span><b>{{ data.queue.failed }}</b>失败</span>
          <span><b>{{ data.queue.completed24h }}</b>24h 完成</span>
        </div>
        <p class="observe-note">
          到期 {{ data.queue.due }} · 失败重试上限 {{ data.queue.maxAttempts }} 次
          <span v-if="data.queue.oldestPendingAt"> · 最老等待 {{ formatMemoryTime(data.queue.oldestPendingAt) }}</span>
        </p>
        <p class="observe-note">
          指标保留 {{ data.retention.retentionDays }} 天 · 当前 {{ data.retention.rows.toLocaleString() }} 行
          <span v-if="data.retention.lastPrunedAt"> · 上次清理 {{ formatMemoryTime(data.retention.lastPrunedAt) }}</span>
        </p>
        <div v-if="data.queue.failedJobs.length" class="failed-jobs">
          <div v-for="job in data.queue.failedJobs" :key="job.id" class="failed-job-row">
            <div>
              <strong>会话 {{ job.conversation_id.slice(0, 10) }}</strong>
              <p>{{ job.last_error || '未知错误' }} · {{ formatMemoryTime(job.updated_at) }}</p>
            </div>
            <el-button size="small" :icon="RotateCcw" @click="retryJob(job.id)">重试</el-button>
          </div>
        </div>
      </article>

      <article class="observe-block">
        <div class="observe-title">
          <Database :size="16" />
          <strong>向量索引</strong>
          <span>{{ data.vector.enabled ? `${data.vector.dimension} 维` : '降级' }}</span>
        </div>
        <div class="coverage-value">{{ formatPercent(data.vector.coverage) }}</div>
        <el-progress :percentage="Math.round(data.vector.coverage * 100)" :show-text="false" :stroke-width="6" />
        <div class="metric-row">
          <span><b>{{ data.vector.indexed }}</b>已索引</span>
          <span><b>{{ data.vector.embedded }}</b>有向量</span>
          <span><b>{{ data.vector.missing }}</b>待回填</span>
        </div>
      </article>

      <article class="observe-block">
        <div class="observe-title">
          <Gauge :size="16" />
          <strong>召回质量</strong>
          <span>最近 {{ data.windowDays }} 天</span>
        </div>
        <div class="metric-row">
          <span><b>{{ formatPercent(data.recall.resultRate) }}</b>有结果率</span>
          <span><b>{{ formatPercent(data.recall.fallbackRate) }}</b>降级率</span>
          <span><b>{{ Math.round(data.recall.avgDurationMs) }}ms</b>平均耗时</span>
          <span><b>{{ Math.round(data.recall.p95DurationMs) }}ms</b>P95</span>
        </div>
        <p class="observe-note">
          共 {{ data.recall.total }} 次召回 · 零结果 {{ data.recall.zeroResults }} 次 · 平均候选 {{ data.recall.avgCandidates.toFixed(1) }}
        </p>
      </article>

      <article class="observe-block">
        <div class="observe-title">
          <Zap :size="16" />
          <strong>提示词缓存</strong>
          <span>最近 {{ data.windowDays }} 天</span>
        </div>
        <div class="coverage-value">{{ formatPercent(data.promptCache.hitRate) }}</div>
        <div class="metric-row">
          <span><b>{{ data.promptCache.cacheReadTokens.toLocaleString() }}</b>命中 token</span>
          <span><b>{{ data.promptCache.cachedCalls }}</b>命中调用</span>
          <span><b>¥{{ data.promptCache.costCny.toFixed(3) }}</b>累计费用</span>
        </div>
        <p class="observe-note">命中调用率 {{ formatPercent(data.promptCache.cachedCallRate) }}</p>
      </article>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted } from 'vue';
import { ElMessage } from 'element-plus';
import {
  Database,
  Gauge,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Workflow,
  Zap,
} from 'lucide-vue-next';
import { useMemoryStore } from '../../stores/memory';
import { formatMemoryTime } from './memory-utils';

const store = useMemoryStore();
const data = computed(() => store.observability);
const activeAlerts = computed(() => data.value?.alerts.firing ?? []);

async function load() {
  try {
    await store.loadObservability();
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : '加载运行观测失败');
  }
}

async function retryJob(id: string) {
  try {
    await store.retryExtractJob(id);
    ElMessage.success('抽取任务已重新入队');
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : '重试失败');
  }
}

function formatPercent(value: number): string {
  return `${Math.round(Math.max(0, Math.min(1, Number(value) || 0)) * 100)}%`;
}

onMounted(load);
</script>

<style scoped>
.observability-section {
  min-width: 0;
}

.observability-loading {
  padding: var(--space-3) 0;
}

.observability-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: var(--space-3);
}

.alert-block {
  grid-column: 1 / -1;
  min-width: 0;
  padding: 14px;
  border: 1px solid color-mix(in srgb, var(--color-warning) 42%, var(--color-border));
  border-radius: var(--radius-sm);
  background: color-mix(in srgb, var(--color-warning) 7%, var(--color-surface));
}

.alert-health {
  border-color: color-mix(in srgb, var(--color-success) 38%, var(--color-border));
  background: color-mix(in srgb, var(--color-success) 6%, var(--color-surface));
}

.alert-health p {
  margin: 8px 0 0 23px;
  color: var(--color-text-secondary);
  font-size: 10px;
}

.alert-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
  margin-top: 12px;
}

.alert-row {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  padding-top: 10px;
  border-top: 1px solid color-mix(in srgb, var(--color-warning) 24%, var(--color-border));
}

.alert-row > div {
  min-width: 0;
}

.alert-row strong {
  font-size: var(--font-size-sm);
}

.alert-row p,
.alert-row span {
  margin: 3px 0 0;
  color: var(--color-text-secondary);
  font-size: 10px;
  line-height: 1.5;
}

.alert-row span {
  display: block;
  color: var(--color-text-tertiary);
}

.observe-block {
  min-width: 0;
  padding: 14px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  background: color-mix(in srgb, var(--color-bg) 38%, var(--color-surface));
}

.observe-title {
  display: flex;
  align-items: center;
  gap: 7px;
  color: var(--color-primary);
}

.observe-title strong {
  color: var(--color-text);
  font-size: var(--font-size-sm);
}

.observe-title span {
  margin-left: auto;
  color: var(--color-text-tertiary);
  font-size: 10px;
}

.metric-row {
  display: flex;
  flex-wrap: wrap;
  gap: 8px 16px;
  margin-top: 12px;
}

.metric-row span {
  color: var(--color-text-secondary);
  font-size: 10px;
}

.metric-row b {
  display: block;
  color: var(--color-text);
  font-family: var(--font-mono);
  font-size: var(--font-size-base);
}

.observe-note {
  margin: 10px 0 0;
  color: var(--color-text-tertiary);
  font-size: 10px;
  line-height: 1.5;
}

.coverage-value {
  margin: 12px 0 7px;
  font-family: var(--font-mono);
  font-size: 24px;
  font-weight: 700;
}

.failed-jobs {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin-top: 10px;
}

.failed-job-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
  padding-top: 7px;
  border-top: 1px solid var(--color-border);
}

.failed-job-row > div {
  min-width: 0;
}

.failed-job-row strong {
  font-size: 10px;
}

.failed-job-row p {
  margin: 2px 0 0;
  overflow: hidden;
  color: var(--color-text-tertiary);
  font-size: 9px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

@media (max-width: 900px) {
  .observability-grid {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
