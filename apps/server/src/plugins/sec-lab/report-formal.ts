// 正式安全测试报告生成（NIST SP 800-115 / OWASP WSTG / CVSS v3.1 分级口径）。
// 只依据作业真实字段；不编造 CVSS 分数、不复述未执行的测试项、不写「给智能体的执行说明」。
import { randomUUID } from 'node:crypto';
import { maskSecrets } from '../sec-lab-tools/scan/redact.js';
import { sortFindings, type Severity } from '../sec-lab-types.js';
import type { ScanFinding, ScanJob, ScanStage } from '../sec-lab-tools/scan/types.js';

export const SECURITY_REPORT_TEMPLATE = `# 安全测试报告 — [系统 / 目标名称]

| 项目 | 内容 |
| --- | --- |
| 报告编号 | [YZ-SEC-YYYYMMDD-NNN] |
| 密级 | [内部 / 秘密 / 未标注] |
| 测试日期 | [YYYY-MM-DD HH:mm ~ HH:mm] |
| 测试人员 | [姓名] |
| 委托 / 授权 | [授权人、授权文件编号、有效期、允许的最高风险级] |
| 依据标准 | NIST SP 800-115、OWASP WSTG、CVSS v3.1 定性分级、GB/T 25000.51-2016 |

## 1. 执行摘要

[一页以内：测了什么、发现了什么（按等级数量 + 最高风险一句话）、业务影响。不写泛化评价。]

## 2. 测试范围与授权

- 授权目标：[域名 / IP / 目录 / 安装包]
- 测试类型：[黑盒 / 灰盒 / 白盒]、[URL / 源码 / 制品 / 自有资产体检]
- 未在范围内：[明确列出未覆盖的系统、接口、模块]

## 3. 测试方法与限制

| 阶段 | 状态 | 耗时 | 说明 |
| --- | --- | --- | --- |

- 覆盖的检测项：[逐项列出实际执行的检查]
- 明确未执行的检测：[写接口、存储型 XSS、业务逻辑、爆破等未覆盖项]
- 工具与版本：[未采集写「未提供」]

## 4. 风险统计

| 严重 | 高危 | 中危 | 低危 | 信息 | 合计 |
| --- | --- | --- | --- | --- | --- |

分级口径：CVSS v3.1 定性等级（严重 9.0–10.0 / 高 7.0–8.9 / 中 4.0–6.9 / 低 0.1–3.9）。本报告未计算 CVSS 基础分与向量，等级来自扫描规则判定，需结合资产重要性二次校准。

与上次完成作业对比：[新增 N / 持续 N / 已修复 N；无上次作业写「无对比基线」]

## 5. 详细发现

### F-01 [标题]

| 项目 | 内容 |
| --- | --- |
| 等级 | [严重/高/中/低/信息] |
| 规则 / 步骤 ID | [ruleId] |
| 位置 | [路径:行号 或 URL] |
| 状态 | [未修复 / 已复测修复 / 基线抑制] |
| 证据 | [脱敏后的真实响应或代码片段] |
| 影响 | [基于证据的具体影响] |
| 修复建议 | [定位到配置项或代码模式的做法] |

## 6. 修复优先级

按严重度与暴露面排序；未做环境与在野利用二次校准，排序不替代企业漏洞管理流程。

## 7. 复测与结论

[只写已复测项的固定/部分修复/尚存状态；未复测写「未复测」，不写「已全部修复」。]

## 8. 附录

- 作业 ID / 阶段日志 / 产物路径
- 基线抑制项清单
- 脱敏说明
`;

const SEVERITY_LEVEL: Record<Severity, string> = {
  critical: '严重',
  high: '高',
  medium: '中',
  low: '低',
  info: '信息',
};

export interface FormalSecurityReportInput {
  job: ScanJob;
  previousJob?: ScanJob;
  generatedAt?: number;
  reportId?: string;
}

function fmtTime(ts?: number): string {
  if (!ts) return '未提供';
  return new Date(ts).toLocaleString('zh-CN', { hour12: false });
}

function fingerprintSet(job?: ScanJob): Set<string> {
  return new Set((job?.findings || []).filter((f) => !f.suppressed).map((f) => f.fingerprint));
}

function comparisonOf(job: ScanJob, previousJob?: ScanJob): { added: number; persisting: number; resolved: number } | null {
  if (!previousJob) return null;
  const prev = fingerprintSet(previousJob);
  const curr = fingerprintSet(job);
  let added = 0;
  let persisting = 0;
  for (const fp of curr) {
    if (prev.has(fp)) persisting += 1;
    else added += 1;
  }
  let resolved = 0;
  for (const fp of prev) if (!curr.has(fp)) resolved += 1;
  return { added, persisting, resolved };
}

function stageLine(stage: ScanStage): string {
  const status = stage.status === 'done' ? '完成' : stage.status === 'running' ? '运行中' : stage.status === 'failed' ? '失败' : '待执行';
  const duration = stage.durationMs !== undefined ? `${(stage.durationMs / 1000).toFixed(1)} s` : '未提供';
  return `| ${maskSecrets(stage.name)} | ${status} | ${duration} | ${maskSecrets(stage.note || '-')} |`;
}

function findingTitleSafe(value: string): string {
  return maskSecrets(String(value || '').replace(/[\r\n|]+/g, ' ')).slice(0, 160);
}

function findingEvidenceSafe(value?: string): string {
  if (!value) return '未提供';
  return maskSecrets(value.replace(/\s+/g, ' ').trim()).slice(0, 600);
}

export function buildFormalSecurityReport(input: FormalSecurityReportInput): {
  markdown: string;
  counts: Record<Severity, number>;
  activeCount: number;
  title: string;
} {
  const { job, previousJob } = input;
  if (!job || typeof job.id !== 'string') throw new Error('缺少有效的扫描作业');
  const generatedAt = input.generatedAt || Date.now();
  const reportId = input.reportId || `YZ-SEC-${new Date(generatedAt).toISOString().slice(0, 10).replace(/-/g, '')}-${randomUUID().replace(/-/g, '').slice(0, 6).toUpperCase()}`;
  const active = sortFindings((job.findings || []).filter((f) => !f.suppressed));
  const suppressed = (job.findings || []).filter((f) => f.suppressed);
  const counts: Record<Severity, number> = { critical: 0, high: 0, medium: 0, low: 0, info: 0 };
  for (const f of active) counts[f.severity] = (counts[f.severity] || 0) + 1;
  const activeCount = active.length;
  const comparison = comparisonOf(job, previousJob);
  const title = `安全测试报告 — ${maskSecrets(job.target)}`;

  const conclusion = job.status !== 'done'
    ? `作业状态为 ${job.status}，未形成完整测试结论。${job.error ? `错误：${maskSecrets(job.error)}` : ''}`
    : activeCount === 0
      ? '本次检测范围内未发现有效安全项；不代表系统不存在未被覆盖的漏洞。'
      : `发现 ${activeCount} 项有效安全项（严重 ${counts.critical}、高 ${counts.high}、中 ${counts.medium}、低 ${counts.low}、信息 ${counts.info}）。${counts.critical || counts.high ? '存在需优先处理的高危及以上项。' : '未发现严重或高危项。'}`;

  const L: string[] = [];
  L.push(`# ${title}`);
  L.push('');
  L.push('| 项目 | 内容 |');
  L.push('| --- | --- |');
  L.push(`| 报告编号 | ${reportId} |`);
  L.push(`| 生成时间 | ${fmtTime(generatedAt)} |`);
  L.push(`| 作业 ID | ${job.id} |`);
  L.push(`| 发起方 | ${job.createdBy === 'agent' ? '智能体' : '人工'} |`);
  L.push(`| 依据标准 | NIST SP 800-115、OWASP WSTG、CVSS v3.1 定性分级 |`);
  L.push('');
  L.push('## 1. 执行摘要');
  L.push('');
  L.push(`- 测试对象：${maskSecrets(job.target)}（${job.kind} / ${maskSecrets(job.profile)}）`);
  L.push(`- 执行时间：${fmtTime(job.createdAt)} ~ ${fmtTime(job.finishedAt)}`);
  L.push(`- 结论：${conclusion}`);
  if (active[0]) L.push(`- 最高等级发现：F-01 ${findingTitleSafe(active[0].title)}（${SEVERITY_LEVEL[active[0].severity]}）`);
  L.push('');
  L.push('## 2. 测试范围与授权');
  L.push('');
  L.push(`- 目标：${maskSecrets(job.target)}`);
  L.push(`- 扫描类型：${job.kind}（profile: ${maskSecrets(job.profile)}）`);
  L.push('- 授权与交战规则：由 sec-lab 授权范围校验后执行；本报告不记录任何凭证明文');
  L.push(`- 基线：${job.baselineId ? maskSecrets(job.baselineId) : '未使用基线抑制'}`);
  L.push('');
  L.push('## 3. 测试方法与限制');
  L.push('');
  L.push('| 阶段 | 状态 | 耗时 | 说明 |');
  L.push('| --- | --- | --- | --- |');
  for (const stage of job.stages || []) L.push(stageLine(stage));
  L.push('');
  L.push('- 分级口径：CVSS v3.1 定性等级（严重 9.0–10.0 / 高 7.0–8.9 / 中 4.0–6.9 / 低 0.1–3.9）；本次未计算 CVSS 基础分与向量，等级来自扫描规则判定，需结合资产重要性二次校准。');
  L.push('- 未覆盖：自动化检测不覆盖写接口负载、存储型/DOM XSS、SSRF、爆破、复杂业务逻辑与人工攻击链；未采集资源与运行时监控。');
  L.push('');
  L.push('## 4. 风险统计');
  L.push('');
  L.push('| 严重 | 高危 | 中危 | 低危 | 信息 | 合计 |');
  L.push('| --- | --- | --- | --- | --- | --- |');
  L.push(`| ${counts.critical} | ${counts.high} | ${counts.medium} | ${counts.low} | ${counts.info} | ${activeCount} |`);
  L.push('');
  if (comparison) {
    L.push(`与上一完成作业 ${previousJob!.id} 对比：新增 ${comparison.added} / 持续 ${comparison.persisting} / 已修复 ${comparison.resolved}。`);
  } else {
    L.push('与历史作业对比：无对比基线，本次为首份或未提供上一完成作业。');
  }
  if (suppressed.length) L.push(`基线抑制项：${suppressed.length} 项（不计入上述风险统计，见附录）。`);
  L.push('');
  L.push('## 5. 详细发现');
  L.push('');
  if (!active.length) {
    L.push('本次有效发现：0 项。');
  }
  active.forEach((f: ScanFinding, index: number) => {
    const num = `F-${String(index + 1).padStart(2, '0')}`;
    L.push(`### ${num} ${findingTitleSafe(f.title)}`);
    L.push('');
    L.push('| 项目 | 内容 |');
    L.push('| --- | --- |');
    L.push(`| 等级 | ${SEVERITY_LEVEL[f.severity]} |`);
    L.push(`| 规则 / 步骤 ID | ${maskSecrets(f.ruleId || '未提供')} |`);
    L.push(`| 位置 | ${maskSecrets(f.location || '未提供')} |`);
    L.push(`| 证据 | ${findingEvidenceSafe(f.evidence)} |`);
    L.push(`| 说明 | ${findingEvidenceSafe(f.detail)} |`);
    L.push(`| 修复建议 | ${f.remediation ? maskSecrets(f.remediation) : '未提供'} |`);
    L.push('');
  });
  L.push('## 6. 修复优先级');
  L.push('');
  L.push('按严重度排序，未做暴露面与在野利用二次校准；实际修复期限应由资产负责人按企业漏洞管理流程确认。');
  L.push('');
  const ordered = active.filter((f) => f.severity === 'critical' || f.severity === 'high');
  if (ordered.length) {
    ordered.forEach((f, i) => L.push(`${i + 1}. [${SEVERITY_LEVEL[f.severity]}] ${findingTitleSafe(f.title)} — ${maskSecrets(f.location || '未提供')}`));
  } else {
    L.push('无严重或高危项；中低危项按常规迭代排期。');
  }
  L.push('');
  L.push('## 7. 复测与结论');
  L.push('');
  L.push(conclusion);
  L.push(comparison ? `- 对比上次作业：新增 ${comparison.added}、持续 ${comparison.persisting}、已修复 ${comparison.resolved}。` : '- 复测状态：未提供历史作业，无法判定修复变化。');
  L.push('');
  L.push('## 8. 附录');
  L.push('');
  L.push(`- 作业 ID：${job.id}`);
  L.push(`- 产物：${job.artifacts?.length ? job.artifacts.map((a) => `${a.kind}:${maskSecrets(a.path)}`).join('；') : '未登记'}`);
  if (suppressed.length) {
    L.push('- 基线抑制项：');
    for (const f of suppressed) L.push(`  - ${maskSecrets(f.ruleId)} · ${findingTitleSafe(f.title)} · ${maskSecrets(f.location || '未提供')}`);
  }
  L.push('- 脱敏说明：报告中的 URL、响应证据与说明已做密钥与地址脱敏；原始敏感值不进入报告。');
  L.push('');

  return { markdown: L.join('\n'), counts, activeCount, title };
}
