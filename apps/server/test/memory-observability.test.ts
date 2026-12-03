import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { db, hasMemoryVec } from '../src/db.js';
import { getMemoryRecallMetrics, normalizeMemoryVector } from '../src/services/memory-service.js';
import {
  evaluateMemoryAlerts,
  getMemoryProductionObservability,
  getMemoryObservability,
  pruneMemoryRecallMetrics,
  renderMemoryPrometheusMetrics,
  retryMemoryExtractJob,
  verifyMemoryMetricsAuthorization,
} from '../src/services/memory-observability.js';

const USER_ID = 'u_memory_observability';
const NOW = Date.UTC(2026, 11, 3, 10, 0, 0);

function insertMemory(id: string, withVector: boolean): void {
  const embedding = Buffer.from(new Float32Array(normalizeMemoryVector([1, 0, 0, 0])!).buffer);
  db.prepare(
    `INSERT INTO memory
     (id, user_id, agent_id, content, tags_json, embedding, metadata_json, created_at,
      last_used_at, type, kind, status, confidence, source_json)
     VALUES (?, ?, NULL, ?, '[]', ?, '{}', ?, ?, 'agent', 'fact', 'active', 1, '{}')`,
  ).run(id, USER_ID, `观测测试 ${id}`, embedding, NOW, NOW);
  if (!withVector || !hasMemoryVec) return;
  const rowid = (db.prepare('SELECT rowid FROM memory WHERE id = ?').get(id) as { rowid: number }).rowid;
  db.prepare(
    `INSERT INTO memory_vec
     (memory_rowid, user_id, memory_type, agent_key, conversation_key, embedding)
     VALUES (?, ?, 'profile', '', '', ?)`,
  ).run(BigInt(rowid), USER_ID, embedding);
}

describe('记忆生产观测', () => {
  beforeAll(() => {
    db.prepare('DELETE FROM memory_extract_job WHERE user_id = ?').run(USER_ID);
    db.prepare('DELETE FROM memory_recall_metric WHERE user_id = ?').run(USER_ID);
    db.prepare('DELETE FROM usage_event WHERE user_id = ?').run(USER_ID);
    db.prepare('DELETE FROM memory_vec WHERE user_id = ?').run(USER_ID);
    db.prepare('DELETE FROM memory WHERE user_id = ?').run(USER_ID);

    for (const [id, status, attempts] of [
      ['job_pending', 'pending', 1],
      ['job_running', 'running', 2],
      ['job_failed', 'failed', 5],
    ] as const) {
      db.prepare(
        `INSERT INTO memory_extract_job
         (id, user_id, conversation_id, agent_id, snapshot_json, status, revision, attempts,
          next_run_at, last_error, created_at, updated_at, completed_at)
         VALUES (?, ?, ?, NULL, '{}', ?, 1, ?, ?, ?, ?, ?, NULL)`,
      ).run(
        id,
        USER_ID,
        `conv_${id}`,
        status,
        attempts,
        NOW + 1000,
        status === 'failed' ? '模型超时' : null,
        NOW - attempts * 60_000,
        NOW,
      );
    }

    for (const [id, resultCount, duration, fallback] of [
      ['metric_1', 2, 20, 'none'],
      ['metric_2', 0, 80, 'embedding_unavailable'],
    ] as const) {
      db.prepare(
        `INSERT INTO memory_recall_metric
         (id, user_id, conversation_id, agent_id, query_hash, vector_available, vector_hits,
          keyword_hits, candidate_count, result_count, duration_ms, fallback_reason, created_at)
         VALUES (?, ?, 'conv_metric', NULL, ?, ?, 3, 1, 4, ?, ?, ?, ?)`,
      ).run(id, USER_ID, id, fallback === 'none' ? 1 : 0, resultCount, duration, fallback, NOW);
    }

    db.prepare(
      `INSERT INTO usage_event
       (id, conversation_id, task_id, user_id, platform_id, model_id, source, kind, units,
        input_tokens, cache_read_tokens, cache_write_tokens, output_tokens, cost_cny,
        price_snapshot_json, estimated, created_at)
       VALUES (?, 'conv_metric', NULL, ?, 'p', 'm', 'main', 'token', NULL, 100, 300, 20, 50, 0.1, NULL, 0, ?)`,
    ).run('usage_metric', USER_ID, NOW);

    insertMemory('mem_indexed', true);
    insertMemory('mem_missing_index', false);
  });

  afterAll(() => {
    db.prepare('DELETE FROM memory_extract_job WHERE user_id = ?').run(USER_ID);
    db.prepare('DELETE FROM memory_recall_metric WHERE user_id = ?').run(USER_ID);
    db.prepare('DELETE FROM usage_event WHERE user_id = ?').run(USER_ID);
    db.prepare('DELETE FROM memory_vec WHERE user_id = ?').run(USER_ID);
    db.prepare('DELETE FROM memory WHERE user_id = ?').run(USER_ID);
  });

  it('聚合队列、死信、向量覆盖、召回质量和缓存收益', () => {
    const result = getMemoryObservability(USER_ID, 7, NOW);
    expect(result.queue.pending).toBe(1);
    expect(result.queue.running).toBe(1);
    expect(result.queue.failed).toBe(1);
    expect(result.queue.failedJobs[0].id).toBe('job_failed');
    expect(result.vector.embedded).toBe(2);
    expect(result.vector.coverage).toBe(hasMemoryVec ? 0.5 : 0);
    expect(result.recall.total).toBe(2);
    expect(result.recall.resultRate).toBe(0.5);
    expect(result.recall.p95DurationMs).toBeGreaterThanOrEqual(20);
    expect(result.recall.fallbackRate).toBe(0.5);
    expect(result.promptCache.cacheReadTokens).toBe(300);
    expect(result.promptCache.hitRate).toBe(0.75);
  });

  it('死信任务可人工重新入队', () => {
    expect(retryMemoryExtractJob(USER_ID, 'job_failed', NOW + 5000)).toBe(true);
    const row = db.prepare('SELECT * FROM memory_extract_job WHERE id = ?').get('job_failed') as any;
    expect(row.status).toBe('pending');
    expect(row.attempts).toBe(0);
    expect(row.next_run_at).toBe(NOW + 5000);
  });

  it('向量检索可用但零命中时仍计入向量调用，而不是降级调用', () => {
    db.prepare(
      `INSERT INTO memory_recall_metric
       (id, user_id, conversation_id, agent_id, query_hash, vector_available, vector_hits,
        keyword_hits, candidate_count, result_count, duration_ms, fallback_reason, created_at)
       VALUES (?, ?, 'conv_metric', NULL, ?, 1, 0, 0, 0, 0, 12, 'vector_candidates_empty', ?)`,
    ).run('metric_zero_hits', USER_ID, 'metric_zero_hits', NOW);

    const metrics = getMemoryRecallMetrics(USER_ID, 7, NOW);
    expect(metrics.total).toBe(3);
    expect(metrics.vectorCalls).toBe(2);
    expect(metrics.fallbackCalls).toBe(2);
  });

  it('召回指标按保留期清理旧数据', () => {
    db.prepare(
      `INSERT INTO memory_recall_metric
       (id, user_id, conversation_id, agent_id, query_hash, vector_available, vector_hits,
        keyword_hits, candidate_count, result_count, duration_ms, fallback_reason, created_at)
       VALUES (?, ?, 'conv_retention', NULL, ?, 1, 1, 0, 1, 1, 10, 'none', ?)`,
    ).run('metric_expired', USER_ID, 'metric_expired', NOW - 91 * 86_400_000);
    db.prepare(
      `INSERT INTO memory_recall_metric
       (id, user_id, conversation_id, agent_id, query_hash, vector_available, vector_hits,
        keyword_hits, candidate_count, result_count, duration_ms, fallback_reason, created_at)
       VALUES (?, ?, 'conv_retention', NULL, ?, 1, 1, 0, 1, 1, 10, 'none', ?)`,
    ).run('metric_fresh', USER_ID, 'metric_fresh', NOW - 86_400_000);

    expect(pruneMemoryRecallMetrics(NOW, 90)).toBeGreaterThanOrEqual(1);
    expect(
      db.prepare('SELECT COUNT(*) AS c FROM memory_recall_metric WHERE id = ?').get('metric_expired'),
    ).toEqual({ c: 0 });
    expect(
      db.prepare('SELECT COUNT(*) AS c FROM memory_recall_metric WHERE id = ?').get('metric_fresh'),
    ).toEqual({ c: 1 });
  });

  it('告警规则覆盖队列、死信、索引、召回与缓存', () => {
    const alerts = evaluateMemoryAlerts({
      queue: {
        pending: 12,
        due: 11,
        failed: 2,
        failed24h: 2,
        oldestPendingAt: NOW - 45 * 60_000,
      },
      vector: { enabled: true, embedded: 100, coverage: 0.72 },
      recall: { total: 30, fallbackRate: 0.55, p95DurationMs: 3_200 },
      promptCache: { calls: 30, hitRate: 0.25 },
    }, NOW);

    expect(alerts.status).toBe('page');
    expect(alerts.firing.map((rule) => rule.id)).toEqual(expect.arrayContaining([
      'extract_queue_stalled',
      'extract_dead_letters',
      'vector_index_gap',
      'recall_fallback_high',
      'recall_latency_p95',
      'prompt_cache_hit_low',
    ]));
  });

  it('Prometheus 出口输出稳定指标且不夹带用户标识', () => {
    const snapshot = getMemoryProductionObservability(7, NOW);
    const text = renderMemoryPrometheusMetrics(snapshot);
    expect(text).toContain('yanzhi_memory_extract_jobs{status="pending"}');
    expect(text).toContain('yanzhi_memory_vector_index_coverage_ratio');
    expect(text).toContain('yanzhi_memory_recall_fallback_ratio');
    expect(text).toContain('yanzhi_memory_prompt_cache_hit_ratio');
    expect(text).toContain('yanzhi_memory_alert_rule{rule="extract_queue_stalled"');
    expect(text).not.toContain(USER_ID);
    expect(text).not.toContain('conv_metric');
  });

  it('BI 拉取令牌按常量时间比较且不接受空值', () => {
    const previous = process.env.MEMORY_METRICS_TOKEN;
    process.env.MEMORY_METRICS_TOKEN = 'memory-metrics-test-token';
    try {
      expect(verifyMemoryMetricsAuthorization('Bearer memory-metrics-test-token')).toBe(true);
      expect(verifyMemoryMetricsAuthorization('memory-metrics-test-token')).toBe(true);
      expect(verifyMemoryMetricsAuthorization('Bearer wrong-token')).toBe(false);
      expect(verifyMemoryMetricsAuthorization(undefined)).toBe(false);
    } finally {
      if (previous === undefined) delete process.env.MEMORY_METRICS_TOKEN;
      else process.env.MEMORY_METRICS_TOKEN = previous;
    }
  });
});
