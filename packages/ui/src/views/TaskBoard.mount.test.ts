// @vitest-environment jsdom
/**
 * 任务看板页真挂载冒烟：七列渲染、卡片渲染、点开详情后出现验收闸门与「在新对话打开」。
 * ★ 网络全 mock：api 客户端、agent store、fetch（看板 SSE）。
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp, nextTick, type App } from 'vue';
import { createPinia } from 'pinia';
import ElementPlus from 'element-plus';

vi.mock('vue-router', () => ({ useRouter: () => ({ push: vi.fn() }) }));

const issue = {
  id: 'i1',
  projectId: 'p1',
  userId: 'u1',
  number: 1,
  identifier: 'YZ-1',
  title: '示例议题',
  description: '需求说明',
  status: 'in_review',
  priority: 'high',
  labels: ['mvp'],
  assigneeAgentId: null,
  startAt: null,
  dueAt: null,
  version: 3,
  conversationId: null,
  agentId: null,
  workspacePath: null,
  gitBranch: null,
  worktreePath: null,
  issueType: 'task',
  assignees: [],
  parentIssueId: null,
  claimedAt: null,
  archived: false,
  createdAt: 0,
  updatedAt: 0,
};

const project = {
  id: 'p1',
  userId: 'u1',
  spaceId: null,
  name: '示例看板',
  issuePrefix: 'YZ',
  issueSeq: 1,
  readme: '',
  defaultAgentId: null,
  automation: {},
  createdAt: 0,
  updatedAt: 0,
};

vi.mock('../api/client', () => ({
  API_BASE: '/api',
  buildRequestHeaders: () => ({}),
  api: {
    get: vi.fn(async (p: string) => {
      if (p.startsWith('/task-board/projects/') && p.endsWith('/issues')) return { data: [issue] };
      if (p.startsWith('/task-board/projects')) return { data: [project] };
      if (p.includes('/attachments')) return { data: [] };
      if (p.startsWith('/task-board/issues/')) {
        return {
          data: {
            issue,
            comments: [],
            relations: { parent: [], blockedBy: [] },
            attachments: [],
            activity: [],
            approvals: [],
            bugs: [],
          },
        };
      }
      if (p.startsWith('/task-board/issues')) return { data: [issue] };
      return { data: [] };
    }),
    post: vi.fn(async () => ({ data: {} })),
    patch: vi.fn(async () => ({ data: {} })),
    delete: vi.fn(async () => ({ data: {} })),
  },
}));

vi.mock('../stores/agent', () => ({
  useAgentStore: () => ({ agents: [], loadAgents: vi.fn() }),
}));

import TaskBoard from './TaskBoard.vue';
import { useTaskBoardStore } from '../stores/taskBoard';

let app: App | null = null;
let host: HTMLElement | null = null;

const flush = async () => {
  for (let i = 0; i < 6; i += 1) await nextTick();
  await new Promise((resolve) => setTimeout(resolve, 20));
  await nextTick();
};

async function mountBoard() {
  host = document.createElement('div');
  document.body.appendChild(host);
  app = createApp(TaskBoard);
  app.use(createPinia());
  app.use(ElementPlus);
  app.mount(host);
  await flush();
  // onMounted 里的 refreshAll 是异步的：显式等它落定再断言
  await useTaskBoardStore().refreshAll();
  await flush();
  return host;
}

afterEach(() => {
  app?.unmount();
  app = null;
  host?.remove();
  host = null;
});

describe('TaskBoard 挂载', () => {
  it('渲染有效状态列与卡片', async () => {
    const el = await mountBoard();
    for (const label of ['等待认领', '处理中', '等你确认', '遇到阻碍', '完成']) {
      expect(el.textContent).toContain(label);
    }
    expect(el.textContent).not.toContain('待立项');
    expect(el.textContent).toContain('示例议题');
    expect(el.textContent).toContain('YZ-1');
  });

  it('提供视图切换、筛选与导入导出入口', async () => {
    const el = await mountBoard();
    expect(el.textContent).toContain('列表');
    expect(el.textContent).toContain('仪表盘');
    expect(el.textContent).toContain('甘特');
    expect(el.textContent).toContain('导出');
    expect(el.textContent).toContain('导入');
    expect(el.textContent).toContain('自动化');
  });

  it('点开卡片后出现「在新对话打开」与验收闸门', async () => {
    const el = await mountBoard();
    const card = el.querySelector('.tb-card') as HTMLElement | null;
    expect(card, '应渲染出议题卡片').toBeTruthy();
    card!.click();
    await flush();

    const store = useTaskBoardStore();
    expect(store.detail?.issue.identifier).toBe('YZ-1');
    // 抽屉 teleport 到 body，所以断言 document.body
    expect(document.body.textContent).toContain('在新对话打开');
    expect(document.body.textContent).toContain('验收通过');
  });
});
