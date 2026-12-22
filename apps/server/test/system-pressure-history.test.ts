import { afterEach, describe, expect, it } from 'vitest';
import { db } from '../src/db.js';
import {
  listPressureHistory, recordPressureSample,
} from '../src/services/system-pressure-history.js';

const inserted: number[] = [];

afterEach(() => {
  for (const ts of inserted.splice(0)) {
    db.prepare('DELETE FROM system_pressure_sample WHERE sampled_at = ?').run(ts);
  }
});

describe('system pressure history', () => {
  it('记录逐次采样、按时间分桶并保留档位切换事件', () => {
    const now = Date.now();
    const samples = [
      { ts: now - 12_000, level: 'normal' as const, cpu: 18, memFree: 0.6, paused: 0 },
      { ts: now - 8_000, level: 'critical' as const, cpu: 97, memFree: 0.05, paused: 2 },
      { ts: now - 4_000, level: 'critical' as const, cpu: 94, memFree: 0.06, paused: 2 },
    ];
    for (const s of samples) {
      inserted.push(s.ts);
      recordPressureSample({
        sampledAt: s.ts,
        level: s.level,
        cpuPct: s.cpu,
        memFreeRatio: s.memFree,
        checkpointEveryStep: s.level !== 'normal',
        autoPauseActive: s.level === 'critical',
        pausedTaskCount: s.paused,
      });
    }
    const result = listPressureHistory('15m', now);
    expect(result.stats.sampleCount).toBeGreaterThanOrEqual(3);
    expect(result.stats.maxCpuPct).toBeGreaterThanOrEqual(97);
    expect(result.points.length).toBeGreaterThanOrEqual(2);
    expect(result.events.some((e) => e.level === 'critical')).toBe(true);
    expect(result.points[result.points.length - 1]?.pausedTaskCount).toBe(2);
  });
});
