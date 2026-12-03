import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import express from 'express';
import { parse } from 'yaml';
import memoryRoutes from '../src/routes/memory.js';

const REPO = resolve(__dirname, '..', '..', '..');
const read = (path: string) => readFileSync(resolve(REPO, path), 'utf8');

describe('记忆生产运营资产', () => {
  it('Prometheus 告警规则覆盖核心记忆症状', () => {
    const rules = parse(read('docs/observability/memory-prometheus-rules.yml')) as {
      groups: Array<{ rules: Array<{ alert: string; expr: string }> }>;
    };
    const allRules = rules.groups.flatMap((group) => group.rules);
    expect(allRules.length).toBeGreaterThanOrEqual(7);
    expect(allRules.map((rule) => rule.alert)).toEqual(expect.arrayContaining([
      'YanzhiMemoryExtractQueueBacklog',
      'YanzhiMemoryExtractQueueStalled',
      'YanzhiMemoryExtractDeadLetters',
      'YanzhiMemoryVectorCoverageLow',
      'YanzhiMemoryRecallFallbackHigh',
      'YanzhiMemoryRecallLatencyHigh',
      'YanzhiMemoryPromptCacheHitLow',
    ]));
    expect(allRules.every((rule) => /yanzhi_memory_/.test(rule.expr))).toBe(true);
  });

  it('Grafana 看板可直接导入并覆盖运行指标', () => {
    const dashboard = JSON.parse(read('docs/observability/memory-grafana-dashboard.json')) as {
      title: string;
      panels: Array<{ targets: Array<{ expr: string }> }>;
    };
    expect(dashboard.title).toBe('言智记忆治理');
    expect(dashboard.panels.length).toBeGreaterThanOrEqual(8);
    const expressions = dashboard.panels.flatMap((panel) => panel.targets.map((target) => target.expr));
    expect(expressions.join('\n')).toContain('yanzhi_memory_vector_index_coverage_ratio');
    expect(expressions.join('\n')).toContain('yanzhi_memory_recall_fallback_ratio');
    expect(expressions.join('\n')).toContain('yanzhi_memory_prompt_cache_hit_ratio');
  });

  it('运行手册包含鉴权、保留和处置说明', () => {
    const guide = read('docs/observability/memory-observability.md');
    expect(guide).toContain('MEMORY_METRICS_TOKEN');
    expect(guide).toContain('MEMORY_RECALL_METRIC_RETENTION_DAYS');
    expect(guide).toContain('memory-prometheus-rules.yml');
    expect(guide).toContain('处置顺序');
  });

  it('Prometheus 路由按服务令牌鉴权并返回 OpenMetrics 文本', async () => {
    const previous = process.env.MEMORY_METRICS_TOKEN;
    process.env.MEMORY_METRICS_TOKEN = 'memory-route-test-token';
    const app = express();
    app.use('/api/memory', memoryRoutes);
    const server = app.listen(0, '127.0.0.1');
    try {
      await new Promise<void>((resolveReady, rejectReady) => {
        server.once('listening', resolveReady);
        server.once('error', rejectReady);
      });
      const address = server.address();
      if (!address || typeof address === 'string') throw new Error('测试服务器未监听端口');
      const base = `http://127.0.0.1:${address.port}/api/memory/metrics`;

      const unauthorized = await fetch(base, {
        headers: { Authorization: 'Bearer wrong-token' },
      });
      expect(unauthorized.status).toBe(401);

      const authorized = await fetch(base, {
        headers: { Authorization: 'Bearer memory-route-test-token' },
      });
      expect(authorized.status).toBe(200);
      expect(authorized.headers.get('content-type')).toContain('text/plain');
      expect(await authorized.text()).toContain('yanzhi_memory_recall_result_ratio');
    } finally {
      await new Promise<void>((resolveClose) => server.close(() => resolveClose()));
      if (previous === undefined) delete process.env.MEMORY_METRICS_TOKEN;
      else process.env.MEMORY_METRICS_TOKEN = previous;
    }
  });
});
