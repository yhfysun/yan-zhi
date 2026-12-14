// 聚合验收（对标 Game-Anything `ga verify` 六道检查）：把已有质量服务收拢成一份可审计的验收契约。
//
// 六项检查：
//   1 playable    能打开/能玩       ← validate(静态) + playtest(无头无报错) —— 硬门
//   2 beginner    新人看得懂         ← 盲玩/隐藏文字（尚未实装，pending，不冒充通过）
//   3 style       选定风格下好看     ← cover(真实运行画面) 作为软门（辅助非硬门）
//   4 fair        好玩且公平(占优捷径)← dominance（尚未实装，pending，不冒充通过）
//   5 groundTruth 领域规则决定结果   ← groundTruth（含“违反规则结局必须变”）—— 硬门
//   6 reproducible可复现/可训练      ← simulate(确定性) —— 硬门
//
// 纪律：pending 的检查绝不计入通过；ok 仅由已实装的硬门(playable/groundTruth/reproducible)决定。
// 单个检查内部失败会被各自服务转成 failed 证据而不抛出，因此这里逐项收集、统一裁决。
import type { GameEvidence, GameEvidenceDiagnostic } from '@yan-zhi/shared';
import { GameStoreError, getGameProject } from './game-project-store.js';
import { writeProjectFiles } from './game-workspace-store.js';
import { validateAndRecordGameProject } from './game-validator.js';
import {
  captureCover,
  runPlaytest,
  runSimulation,
  type PlaytestLauncher,
  type QaTimeouts,
} from './game-qa-service.js';
import { runGroundTruth } from './game-groundtruth-service.js';
import {
  runFairnessCheck,
  runBeginnerCheck,
  type BeginnerResult,
  type FairnessResult,
} from './game-verify-checks.js';

export type GameVerificationCheckId =
  | 'playable'
  | 'beginner'
  | 'style'
  | 'fair'
  | 'groundTruth'
  | 'reproducible';

export type GameVerificationStatus = 'passed' | 'failed' | 'pending';

export interface GameVerificationCheck {
  id: GameVerificationCheckId;
  label: string;
  status: GameVerificationStatus;
  /** 是否计入总门槛（pending/软门为 false） */
  gate: boolean;
  evidenceId?: string;
  artifacts?: string[];
  diagnostics: GameEvidenceDiagnostic[];
}

export interface GameVerificationReport {
  version: 1;
  projectId: string;
  revision: number;
  generatedAt: number;
  ok: boolean;
  checks: GameVerificationCheck[];
}

type EvidenceRunner = () => GameEvidence | Promise<GameEvidence>;

export interface VerifyRunners {
  validate?: EvidenceRunner;
  playtest?: EvidenceRunner;
  cover?: EvidenceRunner;
  groundTruth?: EvidenceRunner;
  simulate?: EvidenceRunner;
  /** 返回结构化检查结论（非 GameEvidence）；缺省走真实浏览器检查 */
  fairness?: () => FairnessResult | Promise<FairnessResult>;
  beginner?: () => BeginnerResult | Promise<BeginnerResult>;
}

export interface RunVerificationInput {
  projectId: string;
  seed?: number;
  launcher?: PlaytestLauncher;
  timeouts?: QaTimeouts;
  /** 注入检查执行器（无浏览器单测用）；缺省走真实 QA 服务 */
  runners?: VerifyRunners;
}

const CHECK_LABELS: Record<GameVerificationCheckId, string> = {
  playable: '能打开、能玩',
  beginner: '新人知道该做什么',
  style: '在选定风格下好看',
  fair: '好玩且公平（无占优捷径）',
  groundTruth: '领域规则决定结果',
  reproducible: '可复现、Agent 可训练',
};

async function resolve(runner: EvidenceRunner | undefined, fallback: EvidenceRunner): Promise<GameEvidence> {
  return await (runner ? runner() : fallback());
}

/** 静态校验结果是 GameValidationResult，这里归一为 GameEvidence，便于统一裁决。 */
function normalizeValidation(projectId: string): GameEvidence {
  const result = validateAndRecordGameProject(projectId);
  return {
    id: result.evidenceId,
    projectId: result.projectId || projectId,
    revision: result.revision,
    kind: 'validate',
    status: result.ok ? 'passed' : 'failed',
    inputHash: result.inputHash,
    artifacts: [],
    diagnostics: result.diagnostics.map((d) => ({ code: d.code, message: d.message, file: d.file, line: d.line })),
    createdAt: Date.now(),
  };
}

function derive(
  id: GameVerificationCheckId,
  evidence: GameEvidence,
  gate: boolean,
): GameVerificationCheck {
  const status: GameVerificationStatus = evidence.status === 'passed' ? 'passed' : 'failed';
  return {
    id,
    label: CHECK_LABELS[id],
    status,
    gate,
    evidenceId: evidence.id,
    diagnostics: evidence.diagnostics,
  };
}

/**
 * 跑一遍聚合验收并把报告写入工程证据目录（evidence/verify/report.json），同时落一条 verify 证据。
 * 任何检查失败都如实反映，pending 项不阻断也不冒充通过。
 */
export async function runGameVerification(input: RunVerificationInput): Promise<GameVerificationReport> {
  const project = getGameProject(input.projectId);
  if (!project) throw new GameStoreError('NOT_FOUND', `工程不存在：${input.projectId}`);

  const runners = input.runners ?? {};
  const seed = input.seed;

  const validateEvidence = await resolve(runners.validate, () => normalizeValidation(project.id));
  const playtestEvidence = await resolve(runners.playtest, () => runPlaytest({ projectId: project.id, launcher: input.launcher, timeouts: input.timeouts }));
  const coverEvidence = await resolve(runners.cover, () => captureCover({ projectId: project.id, launcher: input.launcher, timeouts: input.timeouts }));
  const groundTruthEvidence = await resolve(runners.groundTruth, () => runGroundTruth({ projectId: project.id, seed, launcher: input.launcher, timeouts: input.timeouts }));
  const simulateEvidence = await resolve(runners.simulate, () => runSimulation({ projectId: project.id, seed, launcher: input.launcher, timeouts: input.timeouts }));

  const playableDiagnostics: GameEvidenceDiagnostic[] = [
    ...(validateEvidence.status === 'passed'
      ? []
      : [
          { code: 'VERIFY_STATIC_FAILED', message: '静态校验未通过' } as GameEvidenceDiagnostic,
          ...validateEvidence.diagnostics,
        ]),
    ...(playtestEvidence.status === 'passed' ? [] : playtestEvidence.diagnostics),
  ];
  const playable: GameVerificationCheck = {
    id: 'playable',
    label: CHECK_LABELS.playable,
    status: validateEvidence.status === 'passed' && playtestEvidence.status === 'passed' ? 'passed' : 'failed',
    gate: true,
    evidenceId: playtestEvidence.id || validateEvidence.id,
    diagnostics: playableDiagnostics,
  };

  const fairnessResult = runners.fairness
    ? await runners.fairness()
    : await runFairnessCheck({ projectId: project.id, launcher: input.launcher, timeouts: input.timeouts });
  const beginnerResult = runners.beginner
    ? await runners.beginner()
    : await runBeginnerCheck({ projectId: project.id, launcher: input.launcher, timeouts: input.timeouts });

  const toCheck = (
    id: GameVerificationCheckId,
    result: { status: GameVerificationStatus; diagnostics: GameEvidenceDiagnostic[]; reportPath?: string; artifacts?: string[] },
    gate: boolean,
  ): GameVerificationCheck => ({
    id,
    label: CHECK_LABELS[id],
    status: result.status,
    gate,
    artifacts: result.artifacts ?? (result.reportPath ? [result.reportPath] : undefined),
    diagnostics: result.diagnostics,
  });

  const checks: GameVerificationCheck[] = [
    playable,
    toCheck('beginner', beginnerResult, false),
    derive('style', coverEvidence, false),
    toCheck('fair', fairnessResult, false),
    derive('groundTruth', groundTruthEvidence, true),
    derive('reproducible', simulateEvidence, true),
  ];

  const ok = checks.every((check) => !check.gate || check.status === 'passed');
  const report: GameVerificationReport = {
    version: 1,
    projectId: project.id,
    revision: project.currentRevision,
    generatedAt: Date.now(),
    ok,
    checks,
  };

  const reportPath = 'evidence/verify/report.json';
  writeProjectFiles(project.id, [{ path: reportPath, content: `${JSON.stringify(report, null, 2)}\n` }]);
  // 六道检查各自的证据已由对应服务入库；聚合报告作为可审计产物落盘（不新增证据 kind，避免改 DB CHECK 约束）。
  return report;
}
