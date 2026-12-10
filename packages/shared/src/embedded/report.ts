/**
 * 证据 → 学习报告 / 掌握度聚合（§4.3）。
 *
 * 输入是本机/服务端回传的 EmbeddedLessonEvidence 摘要序列（不含完整日志），
 * 输出每个实验的尝试/通过、真机 vs 模拟、总体掌握度与模块进度，供报告页渲染。
 */
import type { EmbeddedLessonEvidence } from './contracts.js';
import { isEmbeddedEvidencePassing } from './contracts.js';
import { EMBEDDED_EXPERIMENTS } from './experiments.js';

export interface ExperimentMastery {
  readonly experimentId: string;
  readonly title: string;
  readonly module: number;
  readonly attempts: number;
  readonly passed: boolean;
  readonly hasRealPass: boolean;
  readonly latestStatus: EmbeddedLessonEvidence['status'] | 'none';
  readonly lastRecordedAt: number;
}

export interface LearningReport {
  readonly coursePackageId: string;
  readonly experiments: ExperimentMastery[];
  readonly total: number;
  readonly mastered: number;
  readonly realMastered: number;
  readonly coverage: number; // mastered / total，0–1
  readonly byModule: Record<number, { total: number; mastered: number }>;
}

function moduleOf(experimentId: string): number {
  const idx = EMBEDDED_EXPERIMENTS.findIndex((e) => e.experimentId === experimentId);
  return idx >= 0 ? idx + 1 : 0;
}

/** 把证据聚合成学习报告（同一实验取最新一条为准，任何真机通过记为已真机掌握）。 */
export function buildLearningReport(coursePackageId: string, evidence: readonly EmbeddedLessonEvidence[]): LearningReport {
  const latest = new Map<string, EmbeddedLessonEvidence>();
  const realPass = new Set<string>();
  for (const ev of evidence) {
    if (ev.coursePackageId !== coursePackageId) continue;
    const prev = latest.get(ev.experimentId);
    if (!prev || ev.recordedAt >= prev.recordedAt) latest.set(ev.experimentId, ev);
    if (ev.status === 'real-pass' && isEmbeddedEvidencePassing(ev)) realPass.add(ev.experimentId);
  }
  const titleOf = (id: string) => EMBEDDED_EXPERIMENTS.find((e) => e.experimentId === id)?.title ?? id;
  const experiments: ExperimentMastery[] = EMBEDDED_EXPERIMENTS.map((e) => {
    const ev = latest.get(e.experimentId);
    return {
      experimentId: e.experimentId,
      title: titleOf(e.experimentId),
      module: moduleOf(e.experimentId),
      attempts: ev ? 1 : 0,
      passed: ev ? isEmbeddedEvidencePassing(ev) : false,
      hasRealPass: realPass.has(e.experimentId),
      latestStatus: ev?.status ?? 'none',
      lastRecordedAt: ev?.recordedAt ?? 0,
    };
  });
  const mastered = experiments.filter((x) => x.passed).length;
  const realMastered = experiments.filter((x) => x.hasRealPass).length;
  const byModule: Record<number, { total: number; mastered: number }> = {};
  for (const x of experiments) {
    const m = x.module || 0;
    byModule[m] ??= { total: 0, mastered: 0 };
    byModule[m].total += 1;
    if (x.passed) byModule[m].mastered += 1;
  }
  const total = experiments.length;
  return {
    coursePackageId,
    experiments,
    total,
    mastered,
    realMastered,
    coverage: total ? mastered / total : 0,
    byModule,
  };
}

/** 报告 → 学习报告/掌握度文字摘要（≤400，回写课程侧或 AI 上下文用，脱敏）。 */
export function reportSummary(report: LearningReport): string {
  const pct = Math.round(report.coverage * 100);
  const weak = report.experiments.filter((x) => !x.passed).slice(0, 3).map((x) => x.title).join('、');
  return `掌握度 ${report.mastered}/${report.total}（${pct}%），其中真机 ${report.realMastered} 项${weak ? `；待加强：${weak}` : '；全部通过'}`;
}