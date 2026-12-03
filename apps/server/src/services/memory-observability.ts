import { timingSafeEqual } from 'node:crypto';
import { db, MEMORY_VECTOR_DIMENSION } from '../db.js';
import { createLogger } from './logger.js';
import {
  getMemoryExtractQueueStats,
  retryMemoryExtractJob,
} from './memory-extract-jobs.js';
import {
  getMemoryRecallMetrics,
  getMemoryVectorHealth,
  getPromptCacheMetrics,
  memoryVectorEnabled,
} from './memory-service.js';

export { retryMemoryExtractJob };

const logger = createLogger('memory-observability');
const DAY_MS = 86_400_000;
const PRUNE_INTERVAL_MS = 6 * 60 * 60_000;

function positiveIntEnv(name: string, fallback: number): number {
  const value = Number(process.env[name]);
  return Number.isFinite(value) && value >= 1 ? Math.min(3650, Math.floor(value)) : fallback;
}

export const MEMORY_RECALL_METRIC_RETENTION_DAYS = positiveIntEnv(
  'MEMORY_RECALL_METRIC_RETENTION_DAYS',
  90,
);

let maintenanceTimer: NodeJS.Timeout | null = null;
let lastPrunedAt = 0;
let lastPrunedRows = 0;

export type MemoryAlertSeverity = 'ticket' | 'page';

export interface MemoryAlertRule {
  id: string;
  title: string;
  severity: MemoryAlertSeverity;
  firing: boolean;
  summary: string;
  runbook: string;
  value: string;
  threshold: string;
}

export interface MemoryAlertSnapshot {
  status: 'ok' | MemoryAlertSeverity;
  firing: MemoryAlertRule[];
  rules: MemoryAlertRule[];
}

interface AlertInput {
  queue: {
    pending: number;
    due: number;
    failed: number;
    failed24h: number;
    oldestPendingAt: number | null;
  };
  vector: {
    enabled: boolean;
    embedded: number;
    coverage: number;
  };
  recall: {
    total: number;
    fallbackRate: number;
    p95DurationMs: number;
  };
  promptCache: {
    calls: number;
    hitRate: number;
  };
}

function alertRule(input: Omit<MemoryAlertRule, 'firing'> & { firing: boolean }): MemoryAlertRule {
  return input;
}

export function evaluateMemoryAlerts(input: AlertInput, now = Date.now()): MemoryAlertSnapshot {
  const oldestPendingMs = input.queue.oldestPendingAt
    ? Math.max(0, now - input.queue.oldestPendingAt)
    : 0;
  const queueStalled = input.queue.due >= 10 || oldestPendingMs >= 30 * 60_000;
  const queueCritical = input.queue.due >= 50 || oldestPendingMs >= 2 * 60 * 60_000;
  const deadLetters = input.queue.failed24h > 0 || input.queue.failed > 0;
  const vectorGap = input.vector.enabled && input.vector.embedded >= 10 && input.vector.coverage < 0.9;
  const vectorCritical = input.vector.enabled && input.vector.embedded >= 10 && input.vector.coverage < 0.75;
  const fallbackWarn = input.recall.total >= 20 && input.recall.fallbackRate >= 0.25;
  const fallbackCritical = input.recall.total >= 20 && input.recall.fallbackRate >= 0.5;
  const latencyWarn = input.recall.total >= 20 && input.recall.p95DurationMs >= 1_500;
  const latencyCritical = input.recall.total >= 20 && input.recall.p95DurationMs >= 3_000;
  const cacheLow = input.promptCache.calls >= 20 && input.promptCache.hitRate < 0.4;

  const rules: MemoryAlertRule[] = [
    alertRule({
      id: 'extract_queue_stalled',
      title: '抽取队列积压',
      severity: queueCritical ? 'page' : 'ticket',
      firing: queueStalled,
      summary: queueStalled
        ? `到期任务 ${input.queue.due} 个，最老等待 ${Math.round(oldestPendingMs / 60_000)} 分钟`
        : '抽取队列按期消费',
      runbook: '检查后台任务占用与抽取 worker 日志；先恢复 worker，再重试死信。',
      value: `${input.queue.due} 个到期 / ${Math.round(oldestPendingMs / 60_000)} 分钟`,
      threshold: '到期 ≥10 或等待 ≥30 分钟',
    }),
    alertRule({
      id: 'extract_dead_letters',
      title: '抽取死信待处理',
      severity: input.queue.failed24h >= 5 ? 'page' : 'ticket',
      firing: deadLetters,
      summary: deadLetters
        ? `24 小时内失败 ${input.queue.failed24h} 个，当前死信 ${input.queue.failed} 个`
        : '没有待处理死信',
      runbook: '在记忆自动化设置中查看失败原因，修复模型或权限后人工重试。',
      value: `${input.queue.failed} 个死信`,
      threshold: '死信 ≥1',
    }),
    alertRule({
      id: 'vector_index_gap',
      title: '向量索引覆盖不足',
      severity: vectorCritical ? 'page' : 'ticket',
      firing: vectorGap,
      summary: vectorGap
        ? `向量索引覆盖率 ${(input.vector.coverage * 100).toFixed(1)}%，存在待回填记忆`
        : '向量索引覆盖正常',
      runbook: '检查 sqlite-vec 加载与 memory_vec 回填任务，确认新记忆写入触发索引同步。',
      value: `${(input.vector.coverage * 100).toFixed(1)}%`,
      threshold: '有向量记忆 ≥10 且覆盖 <90%',
    }),
    alertRule({
      id: 'recall_fallback_high',
      title: '记忆召回降级偏高',
      severity: fallbackCritical ? 'page' : 'ticket',
      firing: fallbackWarn,
      summary: fallbackWarn
        ? `近窗口降级率 ${(input.recall.fallbackRate * 100).toFixed(1)}%`
        : '记忆召回降级率正常',
      runbook: '检查 embedding 服务与 sqlite-vec；确认向量未丢失后再接受关键词降级。',
      value: `${(input.recall.fallbackRate * 100).toFixed(1)}%`,
      threshold: '请求 ≥20 且降级率 ≥25%',
    }),
    alertRule({
      id: 'recall_latency_p95',
      title: '记忆召回延迟偏高',
      severity: latencyCritical ? 'page' : 'ticket',
      firing: latencyWarn,
      summary: latencyWarn
        ? `召回 P95 ${Math.round(input.recall.p95DurationMs)}ms`
        : '记忆召回延迟正常',
      runbook: '检查 SQLite 锁竞争、embedding 延迟和 memory_vec 查询计划；必要时缩短查询窗口。',
      value: `${Math.round(input.recall.p95DurationMs)}ms`,
      threshold: '请求 ≥20 且 P95 ≥1500ms',
    }),
    alertRule({
      id: 'prompt_cache_hit_low',
      title: '提示词缓存收益偏低',
      severity: 'ticket',
      firing: cacheLow,
      summary: cacheLow
        ? `缓存命中率 ${(input.promptCache.hitRate * 100).toFixed(1)}%`
        : '提示词缓存收益正常',
      runbook: '检查稳定记忆索引是否被动态内容污染，确认 system prompt 前缀未频繁改写。',
      value: `${(input.promptCache.hitRate * 100).toFixed(1)}%`,
      threshold: '调用 ≥20 且命中率 <40%',
    }),
  ];
  const firing = rules.filter((rule) => rule.firing);
  const status: MemoryAlertSnapshot['status'] = firing.some((rule) => rule.severity === 'page')
    ? 'page'
    : firing.length
      ? 'ticket'
      : 'ok';
  return { status, firing, rules };
}

export function pruneMemoryRecallMetrics(
  now = Date.now(),
  retentionDays = MEMORY_RECALL_METRIC_RETENTION_DAYS,
): number {
  const days = Math.max(1, Math.floor(Number(retentionDays) || MEMORY_RECALL_METRIC_RETENTION_DAYS));
  const cutoff = now - days * DAY_MS;
  const info = db.prepare('DELETE FROM memory_recall_metric WHERE created_at < ?').run(cutoff) as {
    changes?: number;
  };
  lastPrunedAt = now;
  lastPrunedRows = Number(info?.changes || 0);
  return lastPrunedRows;
}

export function getMemoryRecallMetricRetention(now = Date.now()) {
  const row = db.prepare(
    'SELECT COUNT(*) AS rows, MIN(created_at) AS oldest_at FROM memory_recall_metric',
  ).get() as { rows?: number; oldest_at?: number | null } | undefined;
  return {
    retentionDays: MEMORY_RECALL_METRIC_RETENTION_DAYS,
    rows: Number(row?.rows || 0),
    oldestAt: row?.oldest_at ? Number(row.oldest_at) : null,
    lastPrunedAt: lastPrunedAt || null,
    lastPrunedRows,
    nextPruneAt: lastPrunedAt ? lastPrunedAt + PRUNE_INTERVAL_MS : now,
  };
}

export function startMemoryObservabilityMaintenance(): void {
  if (maintenanceTimer) return;
  const run = (): void => {
    try {
      const removed = pruneMemoryRecallMetrics();
      if (removed) logger.info(`[memory-observability] 已清理 ${removed} 条过期召回指标`);
    } catch (error) {
      logger.warn('[memory-observability] 过期召回指标清理失败:', error);
    }
  };
  run();
  maintenanceTimer = setInterval(run, PRUNE_INTERVAL_MS);
  maintenanceTimer.unref?.();
  logger.info(
    `[memory-observability] 指标维护已启动（保留 ${MEMORY_RECALL_METRIC_RETENTION_DAYS} 天，每 6 小时清理）`,
  );
}

function windowDays(days: number): number {
  return Math.max(1, Math.min(Number(days) || 7, 365));
}

export function getMemoryObservability(userId: string, days = 7, now = Date.now()) {
  const window = windowDays(days);
  const metrics = {
    generatedAt: now,
    windowDays: window,
    queue: getMemoryExtractQueueStats(userId, now),
    vector: getMemoryVectorHealth(userId),
    recall: getMemoryRecallMetrics(userId, window, now),
    promptCache: getPromptCacheMetrics(userId, window, now),
  };
  return {
    ...metrics,
    retention: getMemoryRecallMetricRetention(now),
    alerts: evaluateMemoryAlerts(metrics, now),
  };
}

export type MemoryObservabilitySnapshot = ReturnType<typeof getMemoryObservability>;

function getSystemQueueMetrics(now: number) {
  const counts = new Map<string, number>();
  const rows = db.prepare(
    'SELECT status, COUNT(*) AS c FROM memory_extract_job GROUP BY status',
  ).all() as Array<{ status: string; c: number }>;
  for (const row of rows) counts.set(row.status, Number(row.c) || 0);
  const oldest = db.prepare(
    `SELECT MIN(created_at) AS at FROM memory_extract_job WHERE status = 'pending'`,
  ).get() as { at?: number | null } | undefined;
  const completed24h = db.prepare(
    'SELECT COUNT(*) AS c FROM memory_extract_job WHERE completed_at IS NOT NULL AND completed_at >= ?',
  ).get(now - DAY_MS) as { c?: number } | undefined;
  const failed24h = db.prepare(
    `SELECT COUNT(*) AS c FROM memory_extract_job WHERE status = 'failed' AND updated_at >= ?`,
  ).get(now - DAY_MS) as { c?: number } | undefined;
  const due = db.prepare(
    `SELECT COUNT(*) AS c FROM memory_extract_job WHERE status = 'pending' AND next_run_at <= ?`,
  ).get(now) as { c?: number } | undefined;
  return {
    pending: counts.get('pending') || 0,
    running: counts.get('running') || 0,
    completed: counts.get('completed') || 0,
    failed: counts.get('failed') || 0,
    due: Number(due?.c || 0),
    oldestPendingAt: oldest?.at ? Number(oldest.at) : null,
    completed24h: Number(completed24h?.c || 0),
    failed24h: Number(failed24h?.c || 0),
  };
}

function getSystemVectorMetrics() {
  const enabled = memoryVectorEnabled();
  const embedded = Number((db.prepare(
    `SELECT COUNT(*) AS c FROM memory
     WHERE embedding IS NOT NULL AND COALESCE(status, 'active') = 'active'`,
  ).get() as { c?: number } | undefined)?.c || 0);
  let indexed = 0;
  if (enabled) {
    try {
      indexed = Number((db.prepare(
        `SELECT COUNT(*) AS c FROM memory m
         JOIN memory_vec v ON v.memory_rowid = m.rowid
         WHERE m.embedding IS NOT NULL AND COALESCE(m.status, 'active') = 'active'`,
      ).get() as { c?: number } | undefined)?.c || 0);
    } catch {
      indexed = 0;
    }
  }
  return {
    enabled,
    dimension: MEMORY_VECTOR_DIMENSION,
    embedded,
    indexed,
    missing: Math.max(0, embedded - indexed),
    coverage: !enabled ? 0 : embedded ? indexed / embedded : 1,
  };
}

function getSystemRecallMetrics(days: number, now: number) {
  const rows = db.prepare(
    `SELECT result_count, duration_ms, vector_available, fallback_reason, candidate_count
     FROM memory_recall_metric WHERE created_at >= ?`,
  ).all(now - days * DAY_MS) as Array<{
    result_count: number;
    duration_ms: number;
    vector_available: number;
    fallback_reason: string | null;
    candidate_count: number;
  }>;
  const total = rows.length;
  const withResults = rows.filter((row) => Number(row.result_count) > 0).length;
  const fallbackCalls = rows.filter(
    (row) => row.fallback_reason && row.fallback_reason !== 'none',
  ).length;
  const vectorCalls = rows.filter((row) => Number(row.vector_available) === 1).length;
  const durations = rows.map((row) => Number(row.duration_ms) || 0).sort((a, b) => a - b);
  const p95 = durations.length
    ? durations[Math.min(durations.length - 1, Math.ceil(durations.length * 0.95) - 1)]
    : 0;
  const candidates = rows.reduce((sum, row) => sum + Number(row.candidate_count || 0), 0);
  return {
    total,
    withResults,
    zeroResults: total - withResults,
    resultRate: total ? withResults / total : 0,
    vectorCalls,
    fallbackCalls,
    fallbackRate: total ? fallbackCalls / total : 0,
    avgCandidates: total ? candidates / total : 0,
    avgDurationMs: total ? durations.reduce((sum, value) => sum + value, 0) / total : 0,
    p95DurationMs: p95,
  };
}

function getSystemPromptCacheMetrics(days: number, now: number) {
  const row = db.prepare(
    `SELECT COUNT(*) AS calls,
            SUM(CASE WHEN cache_read_tokens > 0 THEN 1 ELSE 0 END) AS cached_calls,
            COALESCE(SUM(input_tokens), 0) AS input_tokens,
            COALESCE(SUM(cache_read_tokens), 0) AS cache_read_tokens,
            COALESCE(SUM(cache_write_tokens), 0) AS cache_write_tokens,
            COALESCE(SUM(cost_cny), 0) AS cost_cny
     FROM usage_event WHERE created_at >= ?`,
  ).get(now - days * DAY_MS) as any;
  const calls = Number(row?.calls || 0);
  const cachedCalls = Number(row?.cached_calls || 0);
  const inputTokens = Number(row?.input_tokens || 0);
  const cacheReadTokens = Number(row?.cache_read_tokens || 0);
  return {
    calls,
    cachedCalls,
    cachedCallRate: calls ? cachedCalls / calls : 0,
    inputTokens,
    cacheReadTokens,
    cacheWriteTokens: Number(row?.cache_write_tokens || 0),
    hitRate: inputTokens + cacheReadTokens ? cacheReadTokens / (inputTokens + cacheReadTokens) : 0,
    costCny: Number(row?.cost_cny || 0),
  };
}

export function getMemoryProductionObservability(days = 7, now = Date.now()) {
  const window = windowDays(days);
  const metrics = {
    generatedAt: now,
    windowDays: window,
    queue: getSystemQueueMetrics(now),
    vector: getSystemVectorMetrics(),
    recall: getSystemRecallMetrics(window, now),
    promptCache: getSystemPromptCacheMetrics(window, now),
  };
  return {
    ...metrics,
    retention: getMemoryRecallMetricRetention(now),
    alerts: evaluateMemoryAlerts(metrics, now),
  };
}

function number(value: unknown): string {
  const n = Number(value);
  return Number.isFinite(n) ? String(n) : '0';
}

export function renderMemoryPrometheusMetrics(
  snapshot: ReturnType<typeof getMemoryProductionObservability>,
): string {
  const lines: string[] = [];
  const metric = (
    name: string,
    help: string,
    type: 'gauge' | 'counter',
    samples: Array<{ labels?: Record<string, string>; value: number | string }>,
  ): void => {
    lines.push(`# HELP ${name} ${help}`, `# TYPE ${name} ${type}`);
    for (const sample of samples) {
      const labels = sample.labels
        ? `{${Object.entries(sample.labels).map(([key, value]) => `${key}="${value}"`).join(',')}}`
        : '';
      lines.push(`${name}${labels} ${number(sample.value)}`);
    }
  };

  metric('yanzhi_memory_extract_jobs', 'Memory extraction jobs by status.', 'gauge', [
    { labels: { status: 'pending' }, value: snapshot.queue.pending },
    { labels: { status: 'running' }, value: snapshot.queue.running },
    { labels: { status: 'completed' }, value: snapshot.queue.completed },
    { labels: { status: 'failed' }, value: snapshot.queue.failed },
    { labels: { status: 'due' }, value: snapshot.queue.due },
  ]);
  metric('yanzhi_memory_extract_completed_24h', 'Memory extraction jobs completed in 24h.', 'gauge', [
    { value: snapshot.queue.completed24h },
  ]);
  metric('yanzhi_memory_extract_failed_24h', 'Memory extraction jobs failed in 24h.', 'gauge', [
    { value: snapshot.queue.failed24h },
  ]);
  metric('yanzhi_memory_extract_oldest_pending_seconds', 'Oldest pending memory extraction job age.', 'gauge', [
    {
      value: snapshot.queue.oldestPendingAt
        ? Math.max(0, (snapshot.generatedAt - snapshot.queue.oldestPendingAt) / 1000)
        : 0,
    },
  ]);
  metric('yanzhi_memory_vector_embedded_total', 'Active memories with embeddings.', 'gauge', [
    { value: snapshot.vector.embedded },
  ]);
  metric('yanzhi_memory_vector_indexed_total', 'Active memories indexed in memory_vec.', 'gauge', [
    { value: snapshot.vector.indexed },
  ]);
  metric('yanzhi_memory_vector_index_coverage_ratio', 'memory_vec coverage ratio.', 'gauge', [
    { value: snapshot.vector.coverage },
  ]);
  metric('yanzhi_memory_recall_window_requests', 'Memory recall requests in the observation window.', 'gauge', [
    { value: snapshot.recall.total },
  ]);
  metric('yanzhi_memory_recall_result_ratio', 'Memory recall requests with results.', 'gauge', [
    { value: snapshot.recall.resultRate },
  ]);
  metric('yanzhi_memory_recall_fallback_ratio', 'Memory recall requests using a fallback.', 'gauge', [
    { value: snapshot.recall.fallbackRate },
  ]);
  metric('yanzhi_memory_recall_p95_duration_seconds', 'Memory recall P95 duration.', 'gauge', [
    { value: snapshot.recall.p95DurationMs / 1000 },
  ]);
  metric('yanzhi_memory_prompt_cache_hit_ratio', 'Prompt cache token hit ratio.', 'gauge', [
    { value: snapshot.promptCache.hitRate },
  ]);
  metric('yanzhi_memory_prompt_cache_calls', 'Prompt cache calls in the observation window.', 'gauge', [
    { value: snapshot.promptCache.calls },
  ]);
  metric('yanzhi_memory_prompt_cache_cached_call_ratio', 'Prompt cache call hit ratio.', 'gauge', [
    { value: snapshot.promptCache.cachedCallRate },
  ]);
  metric('yanzhi_memory_alert_firing', 'Firing memory governance alerts by severity.', 'gauge', [
    {
      labels: { severity: 'page' },
      value: snapshot.alerts.firing.filter((rule) => rule.severity === 'page').length,
    },
    {
      labels: { severity: 'ticket' },
      value: snapshot.alerts.firing.filter((rule) => rule.severity === 'ticket').length,
    },
  ]);
  metric('yanzhi_memory_alert_rule', 'Memory governance alert rule state.', 'gauge',
    snapshot.alerts.rules.map((rule) => ({
      labels: { rule: rule.id, severity: rule.severity },
      value: rule.firing ? 1 : 0,
    })),
  );
  metric('yanzhi_memory_recall_metric_rows', 'Retained memory recall metric rows.', 'gauge', [
    { value: snapshot.retention.rows },
  ]);
  metric('yanzhi_memory_recall_metric_retention_days', 'Memory recall metric retention days.', 'gauge', [
    { value: snapshot.retention.retentionDays },
  ]);
  metric('yanzhi_memory_recall_metric_oldest_timestamp_seconds', 'Oldest retained recall metric timestamp.', 'gauge', [
    { value: snapshot.retention.oldestAt ? snapshot.retention.oldestAt / 1000 : 0 },
  ]);
  return `${lines.join('\n')}\n`;
}

export function memoryMetricsServiceTokenConfigured(): boolean {
  return Boolean(process.env.MEMORY_METRICS_TOKEN?.trim());
}

export function verifyMemoryMetricsAuthorization(header: string | undefined): boolean {
  const expected = process.env.MEMORY_METRICS_TOKEN?.trim();
  if (!expected) return false;
  const provided = String(header || '').replace(/^Bearer\s+/i, '').trim();
  const actual = Buffer.from(provided);
  const wanted = Buffer.from(expected);
  return actual.length === wanted.length && timingSafeEqual(actual, wanted);
}
