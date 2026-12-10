/**
 * 实验判分与证据回写（工作层 → 学习层的唯一出口）。
 *
 * 判分只依赖两样：实验声明的 checks + 工作台跑出来的 frames。不允许“点击完成”：
 * `evaluateEmbeddedChecks` 逐条判定，任一未过即 failed；全过才算 simulated-pass / real-pass。
 * 证据里只留摘要（serialSummaryOf）与逐条结论，完整字节留在本机日志缓冲区。
 */
import type {
  EmbeddedExperimentCheck,
  EmbeddedLessonEvidence,
  EmbeddedLessonExperiment,
  EmbeddedLessonExperimentLaunch,
} from './contracts.js';
import { containsBytes, looksLikeHex, parseHexPayload, serialSummaryOf, type SerialFrame } from './serial.js';

/** expect 文本 → 匹配字节：HEX 优先，否则按 ASCII。 */
function expectBytes(expect: string): Uint8Array {
  if (looksLikeHex(expect)) return parseHexPayload(expect) ?? new Uint8Array(0);
  return Uint8Array.from(expect, (ch) => ch.charCodeAt(0) & 0xff);
}

function frameContains(frame: SerialFrame, needle: Uint8Array): boolean {
  if (needle.length === 0) return false;
  return containsBytes(frame.bytes, needle);
}

/** 单条检查判定。 */
export function evalCheck(check: EmbeddedExperimentCheck, frames: readonly SerialFrame[]): boolean {
  switch (check.kind) {
    case 'frame-received':
      return frames.some((frame) => frame.direction === 'rx' && frameContains(frame, expectBytes(check.expect ?? '')));
    case 'frame-sent':
      return frames.some((frame) => frame.direction === 'tx' && frameContains(frame, expectBytes(check.expect ?? '')));
    // field-equals / manual：由界面侧传入人工确认结果，引擎不凭空判过。
    default:
      return false;
  }
}

/**
 * 计算实验检查结论。
 * manualChecks：界面收集的学习者手动确认（{checkId: true}）；未确认的 manual 项记为 false。
 */
export function evaluateEmbeddedChecks(
  experiment: EmbeddedLessonExperiment,
  frames: readonly SerialFrame[],
  manualChecks: Readonly<Record<string, boolean>> = {},
): EmbeddedLessonEvidence['checks'] {
  return experiment.checks.map((check) => ({
    id: check.id,
    passed: check.kind === 'manual' ? manualChecks[check.id] === true : evalCheck(check, frames),
    note: check.note,
  }));
}

/** 组装回写证据。 */
export function buildEmbeddedEvidence(
  experiment: EmbeddedLessonExperiment,
  frames: readonly SerialFrame[],
  context: {
    coursePackageId: string;
    lessonId: string;
    manualChecks?: Record<string, boolean>;
    toolchain?: string;
    board?: string;
    buildLogDigest?: string;
    flashResult?: EmbeddedLessonEvidence['flashResult'];
    now?: () => number;
  },
): EmbeddedLessonEvidence {
  const checks = evaluateEmbeddedChecks(experiment, frames, context.manualChecks);
  const allPassed = checks.length > 0 && checks.every((c) => c.passed);
  const status: EmbeddedLessonEvidence['status'] = allPassed
    ? experiment.transport === 'real-serial' ? 'real-pass' : 'simulated-pass'
    : 'failed';
  return {
    coursePackageId: context.coursePackageId,
    lessonId: context.lessonId,
    experimentId: experiment.experimentId,
    status,
    toolchain: context.toolchain,
    board: context.board,
    buildLogDigest: context.buildLogDigest,
    flashResult: context.flashResult ?? 'skipped',
    serialSummary: serialSummaryOf(frames),
    checks,
    recordedAt: (context.now ?? Date.now)(),
  };
}

/** 课程步骤“在嵌入式模式打开实验”的跳转参数。 */
export function buildExperimentLaunch(
  experiment: EmbeddedLessonExperiment,
  input: { coursePackageId: string; lessonId: string; returnRoute: string; boardProfileId?: string },
): EmbeddedLessonExperimentLaunch {
  return {
    coursePackageId: input.coursePackageId,
    lessonId: input.lessonId,
    experimentId: experiment.experimentId,
    boardProfileId: input.boardProfileId ?? experiment.boardProfileId,
    transport: experiment.transport,
    returnRoute: input.returnRoute,
  };
}


