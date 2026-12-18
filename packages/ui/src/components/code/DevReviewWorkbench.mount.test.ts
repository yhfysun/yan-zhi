// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp, h, nextTick, type App } from 'vue';

const mocks = vi.hoisted(() => ({
  list: vi.fn(),
  detail: vi.fn(),
  diff: vi.fn(),
  createComment: vi.fn(),
  resolveComment: vi.fn(),
}));

vi.mock('../../api/workcells', () => ({
  workcellsApi: {
    list: mocks.list,
    detail: mocks.detail,
    diff: mocks.diff,
    createComment: mocks.createComment,
    resolveComment: mocks.resolveComment,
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

async function mount() {
  mocks.list.mockResolvedValue({ data: { repoRoot: 'C:/repo', workcells: [workcell] } });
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
});
