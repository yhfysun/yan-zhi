// 嵌入式「课程 ↔ 模式 ↔ 证据回写」端到端回归测试。
//
// 钉住的闭环契约（方案 P0 验收「课程闭环」红线）：
//   1) 跳转只带标识：课程侧 requestEmbeddedExperimentLaunch 写入 pendingLaunch，
//      工作台 consumeEmbeddedExperimentLaunch 读取一次并清空（返回课程不会自动重开）；
//   2) 完成必须绑证据：以真实 SerialSession 跑实验 → buildEmbeddedEvidence 判分 →
//      recordEmbeddedEvidence 回写 → isEmbeddedExperimentPassed 才为 true；
//      未跑够帧 / 缺检查项 → 证据 failed → 不得判过（不允许「点击完成」代替证据）；
//   3) 全链路以稳定 experimentId 为键（coursePackageId|experimentId|experimentId），
//      不依赖位置派生 id，符合「不要挂业务绑定在 subject:track:idx」红线。
//
// 环境说明：stores/embedded.ts 是模块级单例 + vue ref（无 DOM），在 import 时读 localStorage。
// 与 mode-mobile-whitelist.test.ts 同法：桩 localStorage + vi.resetModules 取干净单例，避免用例间串状态。

import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  SerialSession,
  buildEmbeddedEvidence,
  isEmbeddedEvidencePassing,
  EMBEDDED_COURSE_PACKAGE_ID,
  EMBEDDED_EXPERIMENTS,
  embeddedExperimentOf,
  embeddedExperimentIdForLesson,
  type EmbeddedLessonEvidence,
} from '@yan-zhi/shared';

type EmbeddedStoreModule = typeof import('./embedded');

class LocalStorageStub {
  private map = new Map<string, string>();
  getItem(k: string): string | null { return this.map.get(k) ?? null; }
  setItem(k: string, v: string): void { this.map.set(k, v); }
  removeItem(k: string): void { this.map.delete(k); }
  clear(): void { this.map.clear(); }
}

async function freshStore(storage: Storage): Promise<EmbeddedStoreModule> {
  vi.resetModules();
  (globalThis as Record<string, unknown>).localStorage = storage;
  return import('./embedded');
}

/** 复刻 EmbeddedSerialPanel.record() 的发送序列：打开 → 取写者 → 逐个发送预设帧。 */
function runExperiment(experimentId: string): EmbeddedLessonEvidence | null {
  const experiment = embeddedExperimentOf(experimentId);
  if (!experiment) return null;
  const session = new SerialSession({
    transport: experiment.transport,
    deviceFrames: experiment.deviceFrames,
    deviceReplies: experiment.deviceReplies,
  });
  session.openSession();
  session.acquireWriter('user');
  for (const preset of experiment.sendFrames) session.write('user', preset.payload);
  // 本测试只跑纯帧判定的实验（无 manual 项）；有 manual 时必须显式确认才判过。
  const manualChecks: Record<string, boolean> = {};
  for (const check of experiment.checks) if (check.kind === 'manual') manualChecks[check.id] = true;
  return buildEmbeddedEvidence(experiment, session.frames, {
    coursePackageId: EMBEDDED_COURSE_PACKAGE_ID,
    lessonId: experiment.experimentId,
    manualChecks,
    board: experiment.boardProfileId,
    flashResult: 'skipped',
  });
}

beforeEach(() => {
  vi.resetModules();
});

describe('嵌入式课程↔模式↔证据 端到端闭环', () => {
  it('跳转标识写入后可被消费一次，消费即清空（返回课程不会自动重开）', async () => {
    const store = await freshStore(new LocalStorageStub() as unknown as Storage);
    const experiment = EMBEDDED_EXPERIMENTS[1]; // l2-gpio
    store.requestEmbeddedExperimentLaunch({
      coursePackageId: EMBEDDED_COURSE_PACKAGE_ID,
      lessonId: experiment.experimentId,
      experimentId: experiment.experimentId,
      boardProfileId: experiment.boardProfileId,
      transport: experiment.transport,
      returnRoute: '/learning?subject=programming',
    });
    expect(store.embeddedPendingLaunch.value?.experimentId).toBe(experiment.experimentId);
    const consumed = store.consumeEmbeddedExperimentLaunch();
    expect(consumed?.experimentId).toBe(experiment.experimentId);
    expect(consumed?.returnRoute).toBe('/learning?subject=programming');
    expect(store.embeddedPendingLaunch.value).toBeNull();
    // 再次消费应为 null（已清空）
    expect(store.consumeEmbeddedExperimentLaunch()).toBeNull();
  });

  it('跑够串口帧 → 回写证据 → 课程侧判定通过（全检查项 pass）', async () => {
    const store = await freshStore(new LocalStorageStub() as unknown as Storage);
    const experimentId = 'embedded-l2-gpio-minimal';
    const evidence = runExperiment(experimentId);
    expect(evidence).not.toBeNull();
    expect(evidence!.status).toBe('simulated-pass');
    expect(evidence!.checks.every((c) => c.passed)).toBe(true);
    expect(isEmbeddedEvidencePassing(evidence)).toBe(true);
    // 证据只带摘要，不含完整字节序列（红线：完整日志不进课程进度）
    expect(evidence!.serialSummary).toContain('rx=');

    store.recordEmbeddedEvidence(evidence!);
    expect(store.isEmbeddedExperimentPassed(EMBEDDED_COURSE_PACKAGE_ID, experimentId, experimentId)).toBe(true);
    expect(store.embeddedEvidenceList.value.some((e) => e.experimentId === experimentId)).toBe(true);
  });

  it('未发送任何帧（只靠上电横幅）→ 需要 frame-sent 的实验判 failed → 不得判过', async () => {
    const store = await freshStore(new LocalStorageStub() as unknown as Storage);
    const experiment = embeddedExperimentOf('embedded-l2-gpio-minimal')!;
    // 复刻面板「打开但不发送」：只有 deviceFrames，没有任何 tx
    const session = new SerialSession({
      transport: experiment.transport,
      deviceFrames: experiment.deviceFrames,
      deviceReplies: experiment.deviceReplies,
    });
    session.openSession();
    const evidence = buildEmbeddedEvidence(experiment, session.frames, {
      coursePackageId: EMBEDDED_COURSE_PACKAGE_ID,
      lessonId: experiment.experimentId,
      flashResult: 'skipped',
    });
    expect(evidence.status).toBe('failed');
    expect(evidence.checks.some((c) => !c.passed)).toBe(true);
    store.recordEmbeddedEvidence(evidence);
    expect(store.isEmbeddedExperimentPassed(EMBEDDED_COURSE_PACKAGE_ID, experiment.experimentId, experiment.experimentId)).toBe(false);
  });

  it('manual 检查项未经确认时不得凭空判过（confirm 后才通过）', async () => {
    const store = await freshStore(new LocalStorageStub() as unknown as Storage);
    const experiment = embeddedExperimentOf('embedded-l1-board-toolchain')!; // 含 1 条 manual（l1-band）
    const session = new SerialSession({
      transport: experiment.transport,
      deviceFrames: experiment.deviceFrames,
      deviceReplies: experiment.deviceReplies,
    });
    session.openSession();
    const unconfirmed = buildEmbeddedEvidence(experiment, session.frames, {
      coursePackageId: EMBEDDED_COURSE_PACKAGE_ID,
      lessonId: experiment.experimentId,
    });
    expect(unconfirmed.status).toBe('failed');
    store.recordEmbeddedEvidence(unconfirmed);
    expect(store.isEmbeddedExperimentPassed(EMBEDDED_COURSE_PACKAGE_ID, experiment.experimentId, experiment.experimentId)).toBe(false);

    const confirmed = buildEmbeddedEvidence(experiment, session.frames, {
      coursePackageId: EMBEDDED_COURSE_PACKAGE_ID,
      lessonId: experiment.experimentId,
      manualChecks: { 'l1-band': true },
    });
    expect(confirmed.status).toBe('simulated-pass');
    store.recordEmbeddedEvidence(confirmed);
    expect(store.isEmbeddedExperimentPassed(EMBEDDED_COURSE_PACKAGE_ID, experiment.experimentId, experiment.experimentId)).toBe(true);
  });

  it('九门实验 id 与课程阶段一一对应（embeddedExperimentIdForLesson 口径）', async () => {
    // 共享层：第 N 课（1 起）映射到第 N 个实验；课程侧 hub 用 stageIndex+1 取实验。
    expect(EMBEDDED_EXPERIMENTS.length).toBe(9);
    expect(embeddedExperimentIdForLesson(1)).toBe('embedded-l1-board-toolchain');
    expect(embeddedExperimentIdForLesson(2)).toBe('embedded-l2-gpio-minimal');
    expect(embeddedExperimentIdForLesson(9)).toBe('embedded-l9-capstone');
    expect(embeddedExperimentIdForLesson(10)).toBeUndefined();
    // 映射出来的 id 都能被实验表命中（课程按钮 → 工作台 openExperiment 前置校验）
    for (let n = 1; n <= 9; n += 1) {
      const id = embeddedExperimentIdForLesson(n);
      expect(id && embeddedExperimentOf(id)).toBeTruthy();
    }
  });
});
