// @vitest-environment jsdom
// 右侧栏工作台快捷视图契约：点按钮在面板内直接查看真实内容、不跳走整页，
// 返回上下文与独立页出口各自保留。
import { describe, it, expect, vi } from 'vitest';
import { createApp, h, nextTick, type App } from 'vue';
import ElementPlus from 'element-plus';

const state = vi.hoisted(() => ({
  issues: [] as any[],
  projects: [] as any[],
  tasks: [] as any[],
  loadProjects: vi.fn(async () => {}),
  loadIssues: vi.fn(async () => {}),
}));

vi.mock('../chat/PublishQueueTab.vue', () => ({
  default: { name: 'PublishQueueTabStub', render: () => h('div', { class: 'stub-publish' }, '发布队列内容') },
}));
vi.mock('../../views/AuditTimeline.vue', () => ({
  default: {
    name: 'AuditTimelineStub',
    props: ['embedded'],
    render: () => h('div', { class: 'stub-audit' }, '审计事件列表'),
  },
}));
vi.mock('../../stores/taskBoard', () => ({
  BOARD_STATUS_LABELS: { todo: '待办', in_progress: '进行中', done: '已完成' },
  useTaskBoardStore: () => ({
    get issues() { return state.issues; },
    get projects() { return state.projects; },
    activeProjectId: '',
    activeProject: null,
    loading: false,
    loadProjects: state.loadProjects,
    loadIssues: state.loadIssues,
  }),
}));
vi.mock('../../stores/scheduledTask', () => ({
  useScheduledTaskStore: () => ({
    get tasks() { return state.tasks; },
    loading: false,
  }),
}));

import ChatContextQuickView from './ChatContextQuickView.vue';

const tick = async () => { for (let i = 0; i < 4; i++) await nextTick(); };

function mountView(view: any, onBack: () => void, onOpenRoute: (p: string) => void): { host: HTMLElement; app: App } {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const app = createApp({
    render: () => h(ChatContextQuickView, {
      view,
      onBack,
      'onOpen-route': onOpenRoute,
    }),
  });
  app.use(ElementPlus);
  app.mount(host);
  return { host, app };
}

describe('ChatContextQuickView 右侧栏内面板', () => {
  it('发布中心与审计时间线在面板内直接渲染真实组件，不触发路由跳转', async () => {
    const back = vi.fn();
    const openRoute = vi.fn();
    const pub = mountView('publish-queue', back, openRoute);
    await tick();
    expect(pub.host.querySelector('.stub-publish')?.textContent).toContain('发布队列内容');
    expect(openRoute).not.toHaveBeenCalled();
    pub.app.unmount(); pub.host.remove();

    const audit = mountView('audit', back, openRoute);
    await tick();
    expect(audit.host.querySelector('.stub-audit')?.textContent).toContain('审计事件列表');
    expect(openRoute).not.toHaveBeenCalled();
    audit.app.unmount(); audit.host.remove();
  });

  it('看板视图读取真实议题列表，返回与独立页出口各自触发', async () => {
    state.issues = [{
      id: 'i1', projectId: 'p1', identifier: 'PRJ-1', title: '修复导出', status: 'in_progress',
      updatedAt: 200, createdAt: 100,
    }];
    state.projects = [];
    const back = vi.fn();
    const openRoute = vi.fn();
    const { host, app } = mountView('task-board', back, openRoute);
    await tick();
    expect(state.loadProjects).toHaveBeenCalled();
    expect(state.loadIssues).toHaveBeenCalled();
    expect(host.querySelector('.ccq-issue')?.textContent).toContain('PRJ-1');
    expect(host.querySelector('.ccq-issue')?.textContent).toContain('进行中');

    (host.querySelector('.ccq-back') as HTMLButtonElement).click();
    expect(back).toHaveBeenCalledTimes(1);
    (host.querySelector('.ccq-open') as HTMLButtonElement).click();
    expect(openRoute).toHaveBeenCalledWith('/task-board');
    app.unmount(); host.remove();
  });

  it('定时任务视图展开完整列表，空态给独立页创建引导', async () => {
    state.tasks = [];
    const { host, app } = mountView('scheduled', vi.fn(), vi.fn());
    await tick();
    expect(host.querySelector('.ccq-empty')?.textContent).toContain('点右上角「独立页打开」');
    app.unmount(); host.remove();
  });
});
