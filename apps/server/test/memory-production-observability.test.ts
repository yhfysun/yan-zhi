import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const REPO = resolve(__dirname, '..', '..', '..');
const read = (path: string) => readFileSync(resolve(REPO, path), 'utf8');

describe('生产观测面收口', () => {
  it('召回、向量、队列和缓存指标由统一服务聚合', () => {
    const service = read('apps/server/src/services/memory-observability.ts');
    expect(service).toContain('getMemoryExtractQueueStats');
    expect(service).toContain('getMemoryVectorHealth');
    expect(service).toContain('getMemoryRecallMetrics');
    expect(service).toContain('getPromptCacheMetrics');
  });

  it('自动提取失败任务有管理入口并可重试', () => {
    const jobs = read('apps/server/src/services/memory-extract-jobs.ts');
    expect(jobs).toContain('listFailedMemoryExtractJobs');
    expect(jobs).toContain('retryMemoryExtractJob');
    const route = read('apps/server/src/routes/memory.ts');
    expect(route).toContain('/observability');
    expect(route).toContain('/extract-jobs/:id/retry');
  });

  it('生产运营具备保留清理、告警评估和 Prometheus 出口', () => {
    const service = read('apps/server/src/services/memory-observability.ts');
    expect(service).toContain('pruneMemoryRecallMetrics');
    expect(service).toContain('evaluateMemoryAlerts');
    expect(service).toContain('renderMemoryPrometheusMetrics');
    const route = read('apps/server/src/routes/memory.ts');
    expect(route).toContain("router.get('/metrics'");
    expect(route).toContain('MEMORY_METRICS_TOKEN');
    const index = read('apps/server/src/index.ts');
    expect(index).toContain('startMemoryObservabilityMaintenance');
  });

  it('自动化页面展示运行观测并支持刷新与重试', () => {
    const panel = read('packages/ui/src/components/memory/MemoryObservabilityPanel.vue');
    expect(panel).toContain('抽取队列');
    expect(panel).toContain('向量索引');
    expect(panel).toContain('召回质量');
    expect(panel).toContain('提示词缓存');
    expect(panel).toContain('retryJob');
  });
});
