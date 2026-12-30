import { describe, it, expect } from 'vitest';
import { buildPerformanceReport, PERFORMANCE_REPORT_TEMPLATE } from '../src/qa/performance-report.js';
import type { QaPerformanceResult, QaPerformanceTestCase } from '@yan-zhi/shared';

const run = (overrides: Partial<QaPerformanceResult> = {}): QaPerformanceResult => ({
  id: 'qa_perf_aaa',
  url: 'https://api.example.com/health',
  method: 'GET',
  concurrency: 50,
  durationMs: 30_000,
  rampUpMs: 0,
  startedAt: 1_700_000_000_000,
  finishedAt: 1_700_000_030_000,
  totalRequests: 3000,
  successRequests: 2997,
  errorRequests: 3,
  bytesReceived: 1_500_000,
  requestsPerSecond: 100,
  minMs: 12,
  p50Ms: 420,
  p95Ms: 780,
  p99Ms: 950,
  maxMs: 1200,
  avgMs: 500,
  errors: [{ message: 'HTTP 503', count: 3 }],
  ...overrides,
});

const AI_SLOP = ['综上所述', '总体来看', '值得注意的是', '建议持续优化', '赋能', '全面保障', '显著提升', '给智能体的执行说明', '一键搞定'];

describe('正式性能测试报告', () => {
  it('阈值全达标给 pass，未达标逐条指出，无阈值给 inconclusive', () => {
    const pass = buildPerformanceReport({
      runs: [run()],
      thresholds: { p95Ms: 800, errorRatePct: 1, minRps: 100 },
      environmentNote: 'Windows 11 / i7 / 16GB，压测机与被测机分离',
    });
    expect(pass.report.conclusion).toBe('pass');
    expect(pass.report.checks.length).toBe(3);
    expect(pass.markdown).toContain('3 项阈值全部达标');

    const fail = buildPerformanceReport({ runs: [run()], thresholds: { p95Ms: 500, errorRatePct: 0.05 } });
    expect(fail.report.conclusion).toBe('fail');
    expect(fail.report.conclusionText).toContain('P95 响应时间');
    expect(fail.report.conclusionText).toContain('错误率');

    const none = buildPerformanceReport({ runs: [run()] });
    expect(none.report.conclusion).toBe('inconclusive');
    expect(none.report.conclusionText).toContain('未配置验收阈值');
  });

  it('计算 Little\'s Law 自洽校验（L = λ × W）', () => {
    const { report, markdown } = buildPerformanceReport({ runs: [run()] });
    // concurrency=50, RPS=100 => 理论平均响应 500ms；实测 avgMs=500 => 偏差 0%
    expect(report.littleLaw).toEqual({ expectedMs: 500, actualMs: 500, deviationPct: 0 });
    expect(markdown).toContain('偏差 0.00%');

    const multi = buildPerformanceReport({ runs: [run(), run({ id: 'qa_perf_bbb', concurrency: 100 })] });
    expect(multi.report.littleLaw).toBeNull();
    expect(multi.markdown).toContain('未计算：需要单档恒定并发');
  });

  it('并发梯度报告输出对比表并识别吞吐平台', () => {
    const low = run({ id: 'r20', concurrency: 20, requestsPerSecond: 100, p95Ms: 200, avgMs: 200, totalRequests: 3000 });
    const high = run({ id: 'r200', concurrency: 200, requestsPerSecond: 101, p95Ms: 1800, avgMs: 1980, totalRequests: 3030 });
    const { markdown } = buildPerformanceReport({ runs: [low, high], thresholds: { p95Ms: 1000 } });
    expect(markdown).toContain('并发从 20 增至 200');
    expect(markdown).toContain('吞吐平台');
    expect(markdown).toContain('分档明细');
  });

  it('缺资源监控时明确写无法定位根因，不臆造 CPU/连接池瓶颈', () => {
    const { markdown, report } = buildPerformanceReport({ runs: [run()] });
    expect(markdown).toContain('无法定位瓶颈根因');
    expect(markdown).toContain('Apdex 未计算');
    expect(report.limitations.some((l) => l.includes('资源指标'))).toBe(true);
    expect(markdown).not.toContain('BCrypt');
    expect(markdown).not.toContain('CPU 饱和');
  });

  it('多步骤导入用例报告如实披露未覆盖串联', () => {
    const testCase: QaPerformanceTestCase = {
      id: 'c1', name: '下单链路', source: 'imported', format: 'jmx',
      concurrency: 20, rampUpSec: 0, durationSec: 10,
      steps: [
        { name: '登录', method: 'POST', url: 'https://api.example.com/login' },
        { name: '下单', method: 'POST', url: 'https://api.example.com/order' },
      ],
      warnings: ['未执行脚本'],
      createdAt: 1_700_000_000_000,
    };
    const { report, markdown } = buildPerformanceReport({ runs: [run()], case: testCase });
    expect(report.limitations.join(' ')).toContain('2 个请求步骤');
    expect(markdown).toContain('导入告警');
  });

  it('去 AI 味：报告正文与空白模板均不含套话或智能体指令', () => {
    const { markdown } = buildPerformanceReport({ runs: [run()], thresholds: { p95Ms: 800 } });
    for (const phrase of AI_SLOP) {
      expect(markdown).not.toContain(phrase);
      expect(PERFORMANCE_REPORT_TEMPLATE).not.toContain(phrase);
    }
    expect(markdown).toContain('## 1. 测试结论');
    expect(markdown).toContain('## 6. 局限性与未覆盖范围');
    expect(markdown).toContain('## 7. 附录');
  });

  it('错误类型分布不足时如实列「未归类错误」', () => {
    const { markdown } = buildPerformanceReport({
      runs: [run({ errorRequests: 10, errors: [{ message: 'HTTP 503', count: 3 }] })],
    });
    expect(markdown).toContain('未归类错误（导入结果未提供类型分布） | 7');
  });

  it('空输入拒绝', () => {
    expect(() => buildPerformanceReport({ runs: [] })).toThrow('没有可用于生成报告');
  });
});
