// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp, h, nextTick, type App } from 'vue';

const mocks = vi.hoisted(() => ({
  list: vi.fn(),
  detail: vi.fn(),
  push: vi.fn(),
}));

vi.mock('../../../api/workcells', () => ({
  workcellsApi: {
    list: mocks.list,
    detail: mocks.detail,
    checkpoint: vi.fn(),
    restoreCheckpoint: vi.fn(),
  },
}));
vi.mock('../../../api/agent-jobs', () => ({
  agentJobsApi: {
    getBinding: vi.fn().mockResolvedValue({ data: null }),
    create: vi.fn(),
    cancel: vi.fn(),
  },
}));
vi.mock('../../../api/enterprise', () => ({
  enterpriseApi: { myNodes: vi.fn().mockResolvedValue([]) },
}));
vi.mock('../../../stores/agent', () => ({
  useAgentStore: () => ({ agents: [], ensureAgents: vi.fn().mockResolvedValue(undefined) }),
}));
vi.mock('../../../stores/code', () => ({
  useCodeStore: () => ({
    projectDir: 'C:/repo',
    setProjectDir: vi.fn(),
  }),
}));
vi.mock('../../../stores/browser', () => ({
  useBrowserStore: () => ({ setBrowserPartition: vi.fn() }),
}));
vi.mock('vue-router', () => ({
  useRouter: () => ({ push: mocks.push }),
}));
vi.mock('element-plus', () => ({
  ElMessage: { success: vi.fn(), error: vi.fn(), warning: vi.fn() },
  ElMessageBox: { confirm: vi.fn().mockResolvedValue(true) },
}));

import AgentWorkcellsPanel from './AgentWorkcellsPanel.vue';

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
  worktreePath: 'C:/tmp/repo-wc_1',
  branch: 'yz/job-wc_1',
  baseRevision: 'abcdef123456',
  headRevision: null,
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
  latestRun: {
    id: 'run_1',
    attempt: 1,
    status: 'succeeded',
    executorKind: 'native',
    provider: null,
    model: null,
    conversationId: 'conv_1',
    errorSummary: null,
    startedAt: 1,
    endedAt: 2,
    changedFiles: ['src/login.ts'],
  },
};

async function mount() {
  mocks.list.mockResolvedValue({
    data: { repoRoot: 'C:/repo', workcells: [workcell] },
  });
  mocks.detail.mockResolvedValue({
    data: { workcell, checkpoints: [] },
  });
  app = createApp({ render: () => h(AgentWorkcellsPanel as never, { active: true }) });
  app.config.warnHandler = () => {};
  const host = document.createElement('div');
  document.body.appendChild(host);
  app.mount(host);
  await nextTick();
  await new Promise((resolve) => setTimeout(resolve, 0));
  await nextTick();
  return host;
}

describe('AgentWorkcellsPanel', () => {
  it('在开发模式左栏显示任务工作区、分支与派生注意力状态', async () => {
    const host = await mount();
    expect(host.textContent).toContain('任务工作区');
    expect(host.textContent).toContain('修复登录超时');
    expect(host.textContent).toContain('待审查');
    expect(host.textContent).toContain('yz/job-wc_1');
    expect(host.querySelector('[aria-label="新任务"]')?.getAttribute('title')).toBe('新任务');
  });

  it('点击工作区加载检查点详情', async () => {
    const host = await mount();
    const item = host.querySelector('.awp-item') as HTMLButtonElement;
    item.click();
    await nextTick();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(mocks.detail).toHaveBeenCalledWith('wc_1');
  });
});
