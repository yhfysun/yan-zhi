// 确定性性能测试报告生成：只依据实测数字与已配置阈值，不生成推测性结论。
import { randomUUID } from 'node:crypto';
import type {
  QaPerformanceReport,
  QaPerformanceResult,
  QaPerformanceTestCase,
  QaPerformanceThresholds,
  QaReportThresholdCheck,
} from '@yan-zhi/shared';

const STANDARD = [
  'GB/T 25000.51-2016（性能效率）',
  'IEEE 829（测试报告结构）',
  'Apache JMeter Dashboard / k6 thresholds（指标口径）',
];

export const PERFORMANCE_REPORT_TEMPLATE = `# 性能测试报告 — [系统/接口名称]

| 项目 | 内容 |
| --- | --- |
| 报告编号 | [YZ-PERF-YYYYMMDD-NNN] |
| 被测版本 / 构建号 | [未填写则写「未提供」] |
| 测试日期 | [YYYY-MM-DD HH:mm ~ HH:mm] |
| 执行人 | [姓名] |
| 用例来源 | [自测 / 他人提供：文件名或平台] |
| 授权范围 | [授权人 / 授权文件编号 / 有效期] |
| 依据标准 | GB/T 25000.51-2016、IEEE 829、JMeter Dashboard / k6 thresholds |

## 1. 测试结论

[通过 / 不通过 / 未判定（未设阈值）]。逐条给出阈值、实测值与判定，不写无数据支撑的总体评价。

| 指标 | 验收阈值 | 实测值 | 判定 |
| --- | --- | --- | --- |
| P95 响应时间 | ≤ [ ] ms | [ ] ms | [通过/不通过] |
| 错误率 | ≤ [ ] % | [ ] % | [通过/不通过] |
| 吞吐量 | ≥ [ ] RPS | [ ] RPS | [通过/不通过] |

## 2. 测试范围与用例

- 覆盖接口 / 场景：[列出 URL 与请求方法]
- 未覆盖场景：[明确列出未测的接口、鉴权链路、多步骤串联等]
- 用例来源：[自编 / 导入文件名与格式；导入脚本只做静态解析的须注明]

## 3. 测试环境与方法

| 项目 | 内容 |
| --- | --- |
| 压测机配置 | [CPU / 内存 / 网络；未提供写「未提供」] |
| 被测环境 | [硬件 / 系统 / 中间件 / 数据库版本] |
| 压测工具 | [言智压测器 / JMeter / k6 / Locust + 版本] |
| 并发梯度 | [如 20 / 50 / 100 / 200] |
| 爬坡与稳态 | [爬坡 N 秒，稳态 N 秒；统计窗口是否剔除爬坡] |
| 数据准备 | [账号数 / 数据量 / 缓存预热状态] |

## 4. 实测结果

### 4.1 汇总

| 总请求 | 成功 | 失败 | 错误率 | 吞吐 RPS | 平均 | P50 | P95 | P99 | 最大 | 接收字节 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |

### 4.2 分档明细

| 并发 | 样本数 | 错误率 | RPS | 平均 ms | P50 | P95 | P99 | 最大 ms |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |

### 4.3 错误分布

| 错误类型 | 次数 | 占比 |
| --- | --- | --- |

### 4.4 数据自洽校验（Little's Law）

L = λ × W。仅当具备恒定并发与平均响应时间时计算，理论平均响应 = 并发数 / RPS，给出偏差%。不满足条件写「未计算」及原因。

## 5. 结果分析

只写实测数字支持的观察（吞吐是否随并发增长、延迟与错误率变化、错误集中类型）。缺少资源监控（CPU/内存/连接池/数据库）时明确写「无法定位根因」，不推测具体组件瓶颈。

## 6. 局限性与未覆盖范围

- [压测机与被测机是否同机]
- [是否做长稳测试]
- [是否采集资源指标]
- [导入结果缺失的字段]

## 7. 附录

- 运行 ID / 时间戳 / 脱敏 URL
- 用例源文件与哈希
- 原始样本文件路径
`;

function fmt(value: number, digits = 2): string {
  if (!Number.isFinite(value)) return '未提供';
  return Number.isInteger(value) ? String(value) : value.toFixed(digits);
}

function pct(numerator: number, denominator: number): string {
  if (!denominator) return '0.00';
  return ((numerator / denominator) * 100).toFixed(2);
}

function fmtBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
}

function fmtTime(ts: number): string {
  return new Date(ts).toLocaleString('zh-CN', { hour12: false });
}

function checkMetric(metric: string, label: string, expected: string, actual: string, passed: boolean): QaReportThresholdCheck {
  return { metric, label, expected, actual, passed };
}

export interface PerformanceReportInput {
  runs: QaPerformanceResult[];
  case?: QaPerformanceTestCase;
  thresholds?: QaPerformanceThresholds;
  environmentNote?: string;
  reportId?: string;
  generatedAt?: number;
}

export function buildPerformanceReport(input: PerformanceReportInput): {
  report: QaPerformanceReport;
  markdown: string;
} {
  const runs = (input.runs || []).filter((r) => r && typeof r.totalRequests === 'number');
  if (!runs.length) throw new Error('没有可用于生成报告的压测结果');

  const thresholds: QaPerformanceThresholds = {
    ...(input.thresholds || input.case?.thresholds || {}),
  };
  const totalRequests = runs.reduce((sum, r) => sum + r.totalRequests, 0);
  const successRequests = runs.reduce((sum, r) => sum + r.successRequests, 0);
  const errorRequests = runs.reduce((sum, r) => sum + r.errorRequests, 0);
  const bytesReceived = runs.reduce((sum, r) => sum + r.bytesReceived, 0);
  const elapsedSeconds = Math.max(0.001, runs.reduce((sum, r) => sum + Math.max(1, r.durationMs), 0) / 1000);
  const overallRps = Number((totalRequests / elapsedSeconds).toFixed(2));
  const errorRatePct = Number(pct(errorRequests, totalRequests));
  const worstP95 = Math.max(...runs.map((r) => r.p95Ms || 0));
  const worstP99 = Math.max(...runs.map((r) => r.p99Ms || 0));
  const bestMin = Math.min(...runs.map((r) => r.minMs || 0));
  const worstMax = Math.max(...runs.map((r) => r.maxMs || 0));

  const checks: QaReportThresholdCheck[] = [];
  if (thresholds.p95Ms !== undefined) {
    checks.push(checkMetric('p95Ms', 'P95 响应时间', `≤ ${fmt(thresholds.p95Ms)} ms`, `${fmt(worstP95)} ms`, worstP95 <= thresholds.p95Ms));
  }
  if (thresholds.errorRatePct !== undefined) {
    checks.push(checkMetric('errorRatePct', '错误率', `≤ ${fmt(thresholds.errorRatePct)} %`, `${fmt(errorRatePct)} %`, errorRatePct <= thresholds.errorRatePct));
  }
  if (thresholds.minRps !== undefined) {
    const minRps = Math.min(...runs.map((r) => r.requestsPerSecond || 0));
    checks.push(checkMetric('minRps', '最低吞吐（单档）', `≥ ${fmt(thresholds.minRps)} RPS`, `${fmt(minRps)} RPS`, minRps >= thresholds.minRps));
  }

  const passedCount = checks.filter((c) => c.passed).length;
  const conclusion: QaPerformanceReport['conclusion'] = !checks.length
    ? 'inconclusive'
    : passedCount === checks.length ? 'pass' : 'fail';
  const conclusionText = !checks.length
    ? '未配置验收阈值，仅记录实测数据，不作通过/不通过判定。'
    : conclusion === 'pass'
      ? `${checks.length} 项阈值全部达标（${passedCount}/${checks.length}）。`
      : `${checks.length - passedCount} 项阈值未达标：${checks.filter((c) => !c.passed).map((c) => c.label).join('、')}。`;

  // Little's Law：仅单档、恒定并发、有平均响应时间且吞吐>0 时计算
  let littleLaw: QaPerformanceReport['littleLaw'] = null;
  const single = runs.length === 1 ? runs[0] : null;
  if (single && single.concurrency > 0 && single.requestsPerSecond > 0 && single.avgMs !== undefined && single.avgMs > 0) {
    const expectedMs = Number((single.concurrency / single.requestsPerSecond * 1000).toFixed(2));
    const deviationPct = Number((Math.abs(single.avgMs - expectedMs) / expectedMs * 100).toFixed(2));
    littleLaw = { expectedMs, actualMs: single.avgMs, deviationPct };
  }

  const limitations: string[] = [];
  if (!checks.length) limitations.push('未配置 P95 / 错误率 / 吞吐验收阈值，无通过判定依据');
  if (runs.some((r) => !r.avgMs)) limitations.push('部分结果缺少平均响应时间，无法做 Little\'s Law 自洽校验');
  if (runs.some((r) => (r.rampUpMs || 0) > 0)) limitations.push('统计窗口包含爬坡阶段，未剔除爬坡样本，吞吐为全程平均值');
  if (runs.some((r) => !r.concurrency)) limitations.push('导入结果未提供并发数，无法分析并发与吞吐的关系');
  if (runs.some((r) => r.durationMs < 60_000)) limitations.push('单次持续时长不足 60 秒，不能评估长稳场景的内存与连接泄漏');
  if (!input.environmentNote?.trim()) limitations.push('测试环境（压测机、被测机、版本与网络）未提供，结果不可横向复现对比');
  limitations.push('未采集 CPU、内存、连接池、I/O 等资源指标，无法定位瓶颈根因');
  limitations.push('Apdex 未计算：结果仅含分位数，缺少逐请求耗时样本');
  if (input.case && input.case.steps.length > 1) {
    limitations.push(`用例含 ${input.case.steps.length} 个请求步骤，当前压测执行面只覆盖单 URL，未验证多步骤串联与鉴权传递`);
  }

  const generatedAt = input.generatedAt || Date.now();
  const reportId = input.reportId || `YZ-PERF-${new Date(generatedAt).toISOString().slice(0, 10).replace(/-/g, '')}-${randomUUID().replace(/-/g, '').slice(0, 6).toUpperCase()}`;
  const caseName = input.case?.name || '临时压测（未保存用例）';
  const caseSource = input.case
    ? `${input.case.source === 'imported' ? '导入' : '自编'} · ${input.case.format ? String(input.case.format).toUpperCase() : '言智标准用例'}`
    : '面板手工配置';

  const report: QaPerformanceReport = {
    id: reportId,
    generatedAt,
    conclusion,
    conclusionText,
    standard: STANDARD,
    caseName,
    caseSource,
    environmentNote: input.environmentNote?.trim() || '未提供',
    thresholds,
    checks,
    runs,
    littleLaw,
    limitations,
  };

  const L: string[] = [];
  L.push(`# 性能测试报告 — ${caseName}`);
  L.push('');
  L.push('| 项目 | 内容 |');
  L.push('| --- | --- |');
  L.push(`| 报告编号 | ${reportId} |`);
  L.push(`| 生成时间 | ${fmtTime(generatedAt)} |`);
  L.push(`| 用例来源 | ${caseSource} |`);
  L.push(`| 执行窗口 | ${fmtTime(Math.min(...runs.map((r) => r.startedAt)))} ~ ${fmtTime(Math.max(...runs.map((r) => r.finishedAt)))} |`);
  L.push(`| 授权确认 | 压测启动前已由操作人确认目标授权（逐次记录） |`);
  L.push(`| 依据标准 | ${STANDARD.join('、')} |`);
  L.push('');
  L.push('## 1. 测试结论');
  L.push('');
  L.push(conclusionText);
  L.push('');
  if (checks.length) {
    L.push('| 指标 | 验收阈值 | 实测值 | 判定 |');
    L.push('| --- | --- | --- | --- |');
    for (const c of checks) L.push(`| ${c.label} | ${c.expected} | ${c.actual} | ${c.passed ? '通过' : '不通过'} |`);
    L.push('');
  }
  L.push('## 2. 测试范围与用例');
  L.push('');
  L.push(`- 用例名称：${caseName}`);
  L.push(`- 用例来源：${caseSource}`);
  const uniqueUrls = Array.from(new Set(runs.map((r) => r.url)));
  for (const url of uniqueUrls) L.push(`- 目标：${url}`);
  if (input.case?.steps.length) {
    L.push('- 用例步骤：');
    for (const s of input.case.steps) L.push(`  1. ${s.method} ${s.url}`);
  }
  L.push('');
  L.push('## 3. 测试环境与方法');
  L.push('');
  L.push(`- 环境说明：${report.environmentNote}`);
  L.push(`- 执行器：${runs.every((r) => r.method === 'IMPORTED') ? '外部导入结果（原始工具未提供）' : '言智测试模式 HTTP/HTTPS 压测器'}`);
  L.push(`- 运行档数：${runs.length}`);
  L.push(`- 并发梯度：${runs.map((r) => r.concurrency || '未提供').join(' / ')}`);
  L.push(`- 单档持续时间（秒）：${runs.map((r) => fmt(r.durationMs / 1000)).join(' / ')}`);
  L.push(`- 单档爬坡时间（秒）：${runs.map((r) => fmt((r.rampUpMs || 0) / 1000)).join(' / ')}`);
  L.push('');
  L.push('## 4. 实测结果');
  L.push('');
  L.push('### 4.1 汇总');
  L.push('');
  L.push('| 总请求 | 成功 | 失败 | 错误率 | 吞吐 RPS | P95 | P99 | 最大延迟 | 接收字节 |');
  L.push('| --- | --- | --- | --- | --- | --- | --- | --- | --- |');
  L.push(`| ${totalRequests} | ${successRequests} | ${errorRequests} | ${fmt(errorRatePct)}% | ${fmt(overallRps)} | ${fmt(worstP95)} ms | ${fmt(worstP99)} ms | ${fmt(worstMax)} ms | ${fmtBytes(bytesReceived)} |`);
  L.push('');
  L.push('### 4.2 分档明细');
  L.push('');
  L.push('| 运行 ID | 并发 | 样本数 | 错误率 | RPS | 平均 ms | P50 | P95 | P99 | 最大 ms | 持续 s |');
  L.push('| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |');
  for (const r of runs) {
    L.push(`| ${r.id} | ${r.concurrency || '未提供'} | ${r.totalRequests} | ${pct(r.errorRequests, r.totalRequests)}% | ${fmt(r.requestsPerSecond)} | ${r.avgMs !== undefined ? fmt(r.avgMs) : '未提供'} | ${fmt(r.p50Ms)} | ${fmt(r.p95Ms)} | ${fmt(r.p99Ms)} | ${fmt(r.maxMs)} | ${fmt(r.durationMs / 1000)} |`);
  }
  L.push('');
  L.push('### 4.3 错误分布');
  L.push('');
  const errorMap = new Map<string, number>();
  for (const r of runs) for (const e of r.errors || []) errorMap.set(e.message, (errorMap.get(e.message) || 0) + e.count);
  const errors = Array.from(errorMap.entries()).sort((a, b) => b[1] - a[1]);
  const classifiedErrors = errors.reduce((sum, [, count]) => sum + count, 0);
  const unclassifiedErrors = Math.max(0, errorRequests - classifiedErrors);
  if (!errors.length && !unclassifiedErrors) {
    L.push('无错误记录。');
  } else {
    L.push('| 错误类型 | 次数 | 占全部请求 |');
    L.push('| --- | --- | --- |');
    for (const [message, count] of errors) L.push(`| ${message} | ${count} | ${pct(count, totalRequests)}% |`);
    if (unclassifiedErrors) L.push(`| 未归类错误（导入结果未提供类型分布） | ${unclassifiedErrors} | ${pct(unclassifiedErrors, totalRequests)}% |`);
  }
  L.push('');
  L.push('### 4.4 数据自洽校验（Little\'s Law）');
  L.push('');
  if (littleLaw) {
    L.push(`L = λ × W：并发 ${single!.concurrency}，实测吞吐 ${fmt(single!.requestsPerSecond)} RPS，理论平均响应 ${fmt(littleLaw.expectedMs)} ms，实测平均响应 ${fmt(littleLaw.actualMs)} ms，偏差 ${littleLaw.deviationPct.toFixed(2)}%。`);
    if ((single!.rampUpMs || 0) > 0) L.push('注：统计含爬坡阶段，理论值只作量级校验。');
  } else {
    L.push('未计算：需要单档恒定并发、吞吐与平均响应时间；当前数据不满足（多档对比 / 并发或平均耗时缺失）。');
  }
  L.push('');
  L.push('## 5. 结果分析');
  L.push('');
  if (runs.length > 1) {
    const byConcurrency = runs.slice().sort((a, b) => (a.concurrency || 0) - (b.concurrency || 0));
    const first = byConcurrency[0];
    const last = byConcurrency[byConcurrency.length - 1];
    if (first.concurrency && last.concurrency && last.concurrency > first.concurrency) {
      const rpsDelta = last.requestsPerSecond - first.requestsPerSecond;
      const p95Delta = last.p95Ms - first.p95Ms;
      L.push(`- 并发从 ${first.concurrency} 增至 ${last.concurrency}：吞吐变化 ${rpsDelta >= 0 ? '+' : ''}${fmt(rpsDelta)} RPS（${fmt(first.requestsPerSecond)} → ${fmt(last.requestsPerSecond)}），P95 变化 ${p95Delta >= 0 ? '+' : ''}${fmt(p95Delta)} ms（${fmt(first.p95Ms)} → ${fmt(last.p95Ms)}）。`);
      const rpsGrowthPct = first.requestsPerSecond > 0 ? (rpsDelta / first.requestsPerSecond) * 100 : 0;
      if (rpsGrowthPct < 5 && p95Delta > 0) {
        L.push(`- 曲线特征：并发增加 ${last.concurrency - first.concurrency} 时吞吐仅变化 ${rpsGrowthPct.toFixed(1)}%（低于 5%），同时 P95 上升 ${fmt(p95Delta)} ms，实测存在吞吐平台。`);
      }
    }
  } else {
    L.push(`- 单档 ${runs[0].concurrency || '未提供'} 并发下：${runs[0].totalRequests} 次请求，错误率 ${pct(runs[0].errorRequests, runs[0].totalRequests)}%，RPS ${fmt(runs[0].requestsPerSecond)}，P95 ${fmt(runs[0].p95Ms)} ms。`);
  }
  L.push('- 瓶颈根因：未采集 CPU / 内存 / 连接池 / 数据库指标，无法定位，需补充资源监控后复测。');
  L.push('');
  L.push('## 6. 局限性与未覆盖范围');
  L.push('');
  for (const item of limitations) L.push(`- ${item}`);
  L.push('');
  L.push('## 7. 附录');
  L.push('');
  L.push('| 运行 ID | 方法 | 脱敏 URL | 开始 | 结束 | 接收字节 |');
  L.push('| --- | --- | --- | --- | --- | --- |');
  for (const r of runs) L.push(`| ${r.id} | ${r.method} | ${r.url} | ${fmtTime(r.startedAt)} | ${fmtTime(r.finishedAt)} | ${fmtBytes(r.bytesReceived)} |`);
  L.push('');
  if (input.case?.warnings.length) {
    L.push('导入告警：');
    for (const warning of input.case.warnings) L.push(`- ${warning}`);
    L.push('');
  }

  return { report, markdown: L.join('\n') };
}
