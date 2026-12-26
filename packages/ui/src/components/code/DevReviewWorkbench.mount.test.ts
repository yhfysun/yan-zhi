// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp, h, nextTick, type App } from 'vue';

const mocks = vi.hoisted(() => ({
  list: vi.fn(),
  detail: vi.fn(),
  diff: vi.fn(),
  createComment: vi.fn(),
  resolveComment: vi.fn(),
  latestFeedback: vi.fn(),
  startFeedback: vi.fn(),
  cancelFeedback: vi.fn(),
  continueFeedback: vi.fn(),
}));

vi.mock('../../api/workcells', () => ({
  workcellsApi: {
    list: mocks.list,
    detail: mocks.detail,
    diff: mocks.diff,
    createComment: mocks.createComment,
    resolveComment: mocks.resolveComment,
    latestFeedback: mocks.latestFeedback,
    startFeedback: mocks.startFeedback,
    cancelFeedback: mocks.cancelFeedback,
    continueFeedback: mocks.continueFeedback,
    sendReviewBatch: vi.fn(),
    acceptAndMerge: vi.fn(),
    checkpoint: vi.fn(),
    restoreCheckpoint: vi.fn(),
  },
}));
vi.mock('element-plus', () => ({
  ElMessage: { success: vi.fn(), error: vi.fn(), warning: vi.fn() },
  ElMessageBox: { confirm: vi.fn().mockResolvedValue(true) },
}));

import DevReviewWorkbench from './DevReviewWorkbench.vue';

let app: App | null = null;

afterEach(() => {
  app?.unmount();
  app = null;
  document.body.innerHTML = '';
  vi.clearAllMocks();
});

const workcell = {
  id: 'wc_1',
  agentJobId: 'job_1',
  title: '修复登录超时',
  repoRoot: 'C:/repo',
  worktreePath: 'C:/tmp/wc_1',
  branch: 'yz/job-wc_1',
  baseRevision: 'abc',
  headRevision: 'def',
  executorAgentId: 'a1',
  status: 'review_pending',
  executionScope: 'local',
  runtimeNodeId: null,
  lastError: null,
  jobStatus: 'awaiting_review',
  jobError: null,
  sourceKind: null,
  sourceId: null,
  createdAt: 1,
  updatedAt: 2,
  checkpointCount: 1,
  latestCheckpoint: null,
  latestRun: null,
};

const diff = `diff --git a/src/login.ts b/src/login.ts
--- a/src/login.ts
+++ b/src/login.ts
@@ -1,2 +1,3 @@
 export function login() {
-  return 1;
+  return 2;
+  // fixed
 }
`;

async function mount(feedback: Record<string, unknown> | null = null) {
  mocks.list.mockResolvedValue({ data: { repoRoot: 'C:/repo', workcells: [workcell] } });
  mocks.latestFeedback.mockResolvedValue({ data: feedback });
  mocks.detail.mockResolvedValue({
    data: {
      workcell,
      job: {
        id: 'job_1',
        title: workcell.title,
        instruction: '修复登录超时并补回归',
        acceptance: ['超时后重试一次'],
        status: 'awaiting_review',
        errorSummary: null,
        workcellId: 'wc_1',
        acceptedBy: null,
        acceptedAt: null,
        updatedAt: 2,
      },
      checkpoints: [{ id: 'cp1', reason: 'run_1_start', createdAt: 1 }],
      comments: [{
        id: 'rc1',
        workcellId: 'wc_1',
        runId: 'run1',
        batchId: null,
        filePath: 'src/login.ts',
        side: 'new',
        startLine: 2,
        endLine: 2,
        hunkHeader: '@@ -1,2 +1,3 @@',
        anchorContext: 'return 2;',
        body: '错误码不要写死',
        status: 'open',
        createdBy: 'u1',
        createdAt: 1,
        resolvedBy: null,
        resolvedAt: null,
      }],
      batches: [],
      evidence: [{
        id: 'ev1',
        kind: 'test',
        label: 'pnpm test',
        status: 'passed',
        ref: null,
        payload: {},
        createdAt: 1,
      }],
      reviews: [],
    },
  });
  mocks.diff.mockResolvedValue({
    data: {
      diff,
      changedFiles: ['src/login.ts'],
      diffTruncated: false,
      headRevision: 'def',
      latestRunDiff: diff,
      latestRunChangedFiles: ['src/login.ts'],
      latestRunDiffTruncated: false,
      latestRunCheckpointId: 'cp1',
      metrics: {
        changedFiles: 1,
        addedLines: 2,
        removedLines: 1,
        newFiles: 0,
        existingFilesChanged: 1,
        shortcutDebts: 1,
        evidenceCount: 1,
        passedEvidence: 1,
        failedEvidence: 0,
        unknownEvidence: 0,
        staleEvidence: 0,
        reviewCount: 0,
        latestReviewStatus: 'pending',
        latestReviewBlockers: 0,
      },
      latestRunMetrics: {
        changedFiles: 1,
        addedLines: 2,
        removedLines: 1,
        newFiles: 0,
        existingFilesChanged: 1,
        shortcutDebts: 1,
        evidenceCount: 1,
        passedEvidence: 1,
        failedEvidence: 0,
        unknownEvidence: 0,
        staleEvidence: 0,
        reviewCount: 0,
        latestReviewStatus: 'pending',
        latestReviewBlockers: 0,
      },
    },
  });
  app = createApp({
    render: () => h(DevReviewWorkbench as never, { repoDir: 'C:/repo', active: true }),
  });
  app.config.warnHandler = () => {};
  const host = document.createElement('div');
  document.body.appendChild(host);
  app.mount(host);
  await nextTick();
  await new Promise((resolve) => setTimeout(resolve, 0));
  await nextTick();
  await new Promise((resolve) => setTimeout(resolve, 0));
  return host;
}

describe('DevReviewWorkbench', () => {
  it('显示差异、行级批注、验证证据与人工合并决策', async () => {
    const host = await mount();
    expect(host.textContent).toContain('修复登录超时');
    expect(host.textContent).toContain('累计差异');
    expect(host.textContent).toContain('最近一轮');
    expect(host.textContent).toContain('return 2;');
    expect(host.textContent).toContain('错误码不要写死');
    expect(host.textContent).toContain('pnpm test');
    expect(host.textContent).toContain('采纳并合入');
    expect(host.textContent).toContain('+2');
    expect(host.textContent).toContain('-1');
    expect(host.textContent).toContain('shortcut 债务 1');
    expect(host.textContent).toContain('验证 1 通过');
    expect(host.textContent).toContain('审查 0 次 · 阻断 0');
  });

  it('点击差异行打开批注编辑器', async () => {
    const host = await mount();
    const line = host.querySelector('.drw-line.is-add') as HTMLButtonElement;
    expect(line).toBeTruthy();
    line.click();
    await nextTick();
    expect(host.querySelector('.drw-composer')).toBeTruthy();
    expect(host.textContent).toContain('添加批注');
  });

  it('显示运行反馈环状态、轮次与取消动作', async () => {
    const host = await mount({
      id: 'fl1',
      userId: 'u1',
      workspaceId: null,
      workcellId: 'wc_1',
      agentJobId: 'job_1',
      mode: 'manual',
      status: 'repairing',
      roundCount: 1,
      maxRounds: 2,
      recipeDigest: 'digest',
      passingHead: null,
      passingSnapshot: null,
      stopReason: null,
      errorSummary: null,
      createdBy: 'u1',
      startedAt: 1,
      endedAt: null,
      createdAt: 1,
      updatedAt: 2,
      rounds: [{
        id: 'fr1',
        loopId: 'fl1',
        workcellId: 'wc_1',
        roundNo: 1,
        beforeHead: 'abc',
        afterHead: null,
        beforeSnapshot: 'snap',
        afterSnapshot: null,
        category: 'code',
        fingerprint: 'fp1',
        summary: {
          failure: {
            category: 'code',
            primary: { file: 'src/feature.ts', line: 12 },
          },
        },
        evidenceIds: ['ev1'],
        agentRunId: 'run2',
        status: 'repairing',
        createdAt: 1,
        updatedAt: 2,
      }],
    });
    expect(host.textContent).toContain('修复中 1/2');
    expect(host.textContent).toContain('第 1 轮');
    expect(host.textContent).toContain('Agent 修复中');
    expect(host.textContent).toContain('代码错误 · src/feature.ts:12');
    expect(host.textContent).toContain('取消');
  });

  it('点击验证并修复会启动手动反馈环', async () => {
    const host = await mount(null);
    const feedback = {
      id: 'fl2',
      userId: 'u1',
      workspaceId: null,
      workcellId: 'wc_1',
      agentJobId: 'job_1',
      mode: 'manual',
      status: 'succeeded',
      roundCount: 0,
      maxRounds: 2,
      recipeDigest: 'digest',
      passingHead: 'def',
      passingSnapshot: 'abcdef1234567890',
      stopReason: null,
      errorSummary: null,
      createdBy: 'u1',
      startedAt: 1,
      endedAt: 2,
      createdAt: 1,
      updatedAt: 2,
      rounds: [],
    };
    mocks.startFeedback.mockResolvedValue({ data: feedback });
    mocks.latestFeedback.mockResolvedValue({ data: feedback });
    const button = Array.from(host.querySelectorAll('button'))
      .find((item) => item.textContent?.includes('验证并修复')) as HTMLButtonElement | undefined;
    expect(button).toBeTruthy();
    button!.click();
    await nextTick();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(mocks.startFeedback).toHaveBeenCalledWith('wc_1', { mode: 'manual', maxRounds: 2 });
    expect(host.textContent).toContain('验证通过');
  });
});
