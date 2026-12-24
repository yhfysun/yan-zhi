import { describe, expect, it } from 'vitest';
import {
  scanJobDetail,
  scanJobSummaries,
  scanJobSummary,
} from '../src/plugins/sec-lab-tools/scan/insights.js';
import type { ScanFinding, ScanJob } from '../src/plugins/sec-lab-tools/scan/types.js';

function finding(overrides: Partial<ScanFinding> & Pick<ScanFinding, 'fingerprint'>): ScanFinding {
  return {
    ruleId: 'rule',
    title: '测试发现',
    severity: 'medium',
    detail: 'detail',
    location: 'app.ts:1',
    ...overrides,
  };
}

function job(
  id: string,
  createdAt: number,
  findings: ScanFinding[],
  overrides: Partial<ScanJob> = {},
): ScanJob {
  return {
    id,
    kind: 'source',
    target: 'D:\\repo',
    profile: 'standard',
    status: 'done',
    stages: [
      { name: '规则扫描', status: 'done', durationMs: 12, note: '完成' },
      { name: '汇总', status: 'done' },
    ],
    findings,
    artifacts: [],
    createdAt,
    finishedAt: createdAt + 100,
    createdBy: 'human',
    ...overrides,
  };
}

describe('scan insights', () => {
  it('按有效发现统计严重度，并保留基线抑制数量', () => {
    const current = job('sj_current', 200, [
      finding({ fingerprint: 'a', severity: 'high' }),
      finding({ fingerprint: 'b', severity: 'critical', suppressed: true }),
      finding({ fingerprint: 'c', severity: 'low' }),
    ], { baselineId: 'bl_1' });
    const summary = scanJobSummary(current, [current]);
    expect(summary.activeCount).toBe(2);
    expect(summary.suppressedCount).toBe(1);
    expect(summary.severityCounts).toMatchObject({
      critical: 0,
      high: 1,
      medium: 0,
      low: 1,
      info: 0,
      total: 2,
    });
    expect(summary.durationMs).toBe(100);
  });

  it('与上一完成作业对比新增、持续和已修复', () => {
    const previous = job('sj_previous', 100, [
      finding({ fingerprint: 'a' }),
      finding({ fingerprint: 'b' }),
    ]);
    const current = job('sj_current', 200, [
      finding({ fingerprint: 'a' }),
      finding({ fingerprint: 'c', severity: 'high' }),
    ]);
    const detail = scanJobDetail(current, [previous, current]);
    expect(detail.baselineUsed).toBe(false);
    expect(detail.comparison).toEqual({
      available: true,
      previousJobId: 'sj_previous',
      addedCount: 1,
      persistingCount: 1,
      resolvedCount: 1,
    });
    expect(detail.stages).toHaveLength(2);
  });

  it('历史列表按时间倒序并限制为最近 50 条', () => {
    const jobs = Array.from({ length: 55 }, (_, index) => (
      job(`sj_${index}`, index + 1, [])
    ));
    const list = scanJobSummaries(jobs);
    expect(list).toHaveLength(50);
    expect(list[0].id).toBe('sj_54');
  });
});
