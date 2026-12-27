// ygeo 同口径回归基准（2026-12-27）：12 用例断言通过率 / 冷启动 / 完成 token。
import { describe, expect, it } from 'vitest';
import { YGEO_BENCHMARK_CASES, runYgeoBenchmark } from '../../../scripts/ygeo-benchmark';

describe('ygeo 回归基准脚本', () => {
  it('12 个用例全部通过，产出冷启动/完成 token/pass rate 指标', () => {
    expect(YGEO_BENCHMARK_CASES).toHaveLength(12);
    const result = runYgeoBenchmark();
    expect(result.totalCases).toBe(12);
    expect(result.passed).toBe(12);
    expect(result.passRate).toBe(1);
    expect(result.coldStartMs).toBeGreaterThanOrEqual(0);
    expect(result.totalMs).toBeGreaterThanOrEqual(0);
    expect(result.totalTokens).toBeGreaterThan(0);
    for (const c of result.cases) {
      expect(c.ok, `${c.id}: ${c.error}`).toBe(true);
      expect(c.tokens).toBeGreaterThan(0);
    }
  });
});
