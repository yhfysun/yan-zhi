// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp, h, nextTick, type App } from 'vue';

const mocks = vi.hoisted(() => ({
  issueLinks: vi.fn(),
  push: vi.fn(),
}));

vi.mock('../../api/agent-jobs', () => ({
  agentJobsApi: {
    issueLinks: mocks.issueLinks,
    delegateIssue: vi.fn(),
    getBinding: vi.fn().mockResolvedValue({ data: null }),
  },
}));
vi.mock('../../api/enterprise', () => ({
  enterpriseApi: { myNodes: vi.fn().mockResolvedValue([]) },
}));
vi.mock('../../stores/agent', () => ({
  useAgentStore: () => ({ agents: [], ensureAgents: vi.fn().mockResolvedValue(undefined) }),
}));
vi.mock('vue-router', () => ({
  useRouter: () => ({ push: mocks.push }),
}));
vi.mock('element-plus', () => ({
  ElMessage: { success: vi.fn(), error: vi.fn(), warning: vi.fn() },
}));

import TaskAiDelegation from './TaskAiDelegation.vue';

let app: App | null = null;

afterEach(() => {
  app?.unmount();
  app = null;
  document.body.innerHTML = '';
  vi.clearAllMocks();
});

const issue = {
  id: 'issue-1',
  projectId: 'p1',
  number: 1,
  identifier: 'P-1',
  title: '已领取任务',
  description: '完成一件事',
  status: 'in_progress' as const,
  priority: 'medium' as const,
  assigneeAgentId: null,
  labels: [],
  startAt: null,
  dueAt: null,
  version: 2,
  workspacePath: null,
  gitBranch: null,
  worktreePath: null,
  conversationId: null,
  issueType: 'task' as const,
  assignees: [{ id: 'u1', kind: 'user' as const, name: '我' }],
  parentIssueId: null,
  createdAt: 1,
  updatedAt: 2,
};

async function mount(links: any) {
  mocks.issueLinks.mockResolvedValue({ data: links });
  app = createApp({
    render: () => h(TaskAiDelegation as never, { issue }),
  });
  app.config.warnHandler = () => {};
  const host = document.createElement('div');
  document.body.appendChild(host);
  app.mount(host);
  await nextTick();
  await new Promise((resolve) => setTimeout(resolve, 0));
  await nextTick();
  return host;
}

describe('TaskAiDelegation', () => {
  it('已领取且未代办时显示「交给 AI」', async () => {
    const host = await mount({ activeJob: null, jobs: [], marker: '' });
    expect(host.textContent).toContain('AI 代办');
    expect(host.textContent).toContain('交给 AI');
    expect(host.textContent).not.toContain('已自动完成');
  });

  it('有活跃 AI 工作单时显示派生状态与查看入口，不改人员任务状态', async () => {
    const host = await mount({
      activeJob: { id: 'job-1', title: '修复登录', status: 'running' },
      jobs: [],
      marker: '执行中',
    });
    expect(host.textContent).toContain('执行中');
    expect(host.textContent).toContain('查看 AI 执行');
    expect(host.textContent).toContain('负责人仍是你');
  });
});
