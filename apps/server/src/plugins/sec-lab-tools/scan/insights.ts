import type {
  QaSecurityFinding,
  QaSecurityJobDetail,
  QaSecurityJobSummary,
  QaSecurityScanComparison,
  QaSecuritySeverity,
  QaSecuritySeverityCounts,
} from '@yan-zhi/shared';
import type { ScanFinding, ScanJob } from './types.js';

const SEVERITIES: QaSecuritySeverity[] = ['critical', 'high', 'medium', 'low', 'info'];

function emptyCounts(): QaSecuritySeverityCounts {
  return { critical: 0, high: 0, medium: 0, low: 0, info: 0, total: 0 };
}

function countsOf(findings: ScanFinding[]): QaSecuritySeverityCounts {
  const counts = emptyCounts();
  for (const finding of findings) {
    if (SEVERITIES.includes(finding.severity)) counts[finding.severity] += 1;
    counts.total += 1;
  }
  return counts;
}

function previousJobFor(job: ScanJob, jobs: ScanJob[]): ScanJob | undefined {
  return jobs
    .filter((candidate) => (
      candidate.id !== job.id
      && candidate.kind === job.kind
      && candidate.target === job.target
      && candidate.createdAt <= job.createdAt
      && candidate.status === 'done'
    ))
    .sort((a, b) => b.createdAt - a.createdAt)[0];
}

function compareWithPrevious(job: ScanJob, previous: ScanJob | undefined): QaSecurityScanComparison {
  if (!previous) {
    return { available: false, addedCount: 0, persistingCount: 0, resolvedCount: 0 };
  }
  const current = new Set(job.findings.map((finding) => finding.fingerprint));
  const prior = new Set(previous.findings.map((finding) => finding.fingerprint));
  let addedCount = 0;
  let persistingCount = 0;
  let resolvedCount = 0;
  for (const fingerprint of current) {
    if (prior.has(fingerprint)) persistingCount += 1;
    else addedCount += 1;
  }
  for (const fingerprint of prior) {
    if (!current.has(fingerprint)) resolvedCount += 1;
  }
  return {
    available: true,
    previousJobId: previous.id,
    addedCount,
    persistingCount,
    resolvedCount,
  };
}

function findingView(finding: ScanFinding): QaSecurityFinding {
  return {
    title: finding.title,
    severity: finding.severity,
    detail: finding.detail,
    ...(finding.remediation ? { remediation: finding.remediation } : {}),
    ...(finding.evidence ? { evidence: finding.evidence } : {}),
    ruleId: finding.ruleId,
    location: finding.location,
    fingerprint: finding.fingerprint,
    suppressed: finding.suppressed === true,
  };
}

export function scanJobSummary(job: ScanJob, jobs: ScanJob[]): QaSecurityJobSummary {
  const active = job.findings.filter((finding) => !finding.suppressed);
  const suppressedCount = job.findings.length - active.length;
  const previous = previousJobFor(job, jobs);
  return {
    id: job.id,
    kind: job.kind,
    target: job.target,
    profile: job.profile,
    status: job.status,
    ...(job.summary ? { summary: job.summary } : {}),
    ...(job.error ? { error: job.error } : {}),
    ...(job.baselineId ? { baselineId: job.baselineId } : {}),
    createdAt: job.createdAt,
    ...(job.finishedAt ? { finishedAt: job.finishedAt } : {}),
    ...(job.finishedAt ? { durationMs: Math.max(0, job.finishedAt - job.createdAt) } : {}),
    createdBy: job.createdBy,
    activeCount: active.length,
    suppressedCount,
    severityCounts: countsOf(active),
    comparison: compareWithPrevious(job, previous),
  };
}

export function scanJobDetail(job: ScanJob, jobs: ScanJob[]): QaSecurityJobDetail {
  const summary = scanJobSummary(job, jobs);
  return {
    ...summary,
    stages: job.stages.map((stage) => ({
      name: stage.name,
      status: stage.status,
      ...(stage.startedAt ? { startedAt: stage.startedAt } : {}),
      ...(stage.durationMs !== undefined ? { durationMs: stage.durationMs } : {}),
      ...(stage.note ? { note: stage.note } : {}),
    })),
    findings: job.findings.map(findingView),
    artifacts: job.artifacts.map((artifact) => ({
      kind: artifact.kind,
      path: artifact.path,
      ...(artifact.note ? { note: artifact.note } : {}),
    })),
    baselineUsed: Boolean(job.baselineId),
  };
}

export function scanJobSummaries(jobs: ScanJob[]): QaSecurityJobSummary[] {
  return [...jobs]
    .filter((job) => Boolean(job) && typeof job.id === 'string')
    .sort((a, b) => b.createdAt - a.createdAt)
    .slice(0, 50)
    .map((job) => scanJobSummary(job, jobs));
}
