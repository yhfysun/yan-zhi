// @vitest-environment jsdom
// 定时任务工作区空间收口守门（2026-12-30）：
// 合并双层页头、去掉 220px 空侧栏与 1180px 限宽，分类 tab 与操作按钮同处顶部一行，
// 列表/表单吃满可用宽度；同时保留三类面板切换与 ?create= 深链开表单。
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createApp, h, nextTick, type App } from 'vue';
import { createPinia } from 'pinia';
import ElementPlus from 'element-plus';
import * as Icons from '@element-plus/icons-vue';

const openCreate = vi.fn();
const replace = vi.fn(async () => {});

vi.mock('vue-router', () => ({
  useRoute: () => ({ path: '/scheduled-tasks', query: {} }),
  useRouter: () => ({ replace }),
}));

vi.mock('../components/chat/ScheduledTaskDialog.vue', () => ({
  default: {
    name: 'ScheduledTaskDialogStub',
    setup: (_: unknown, { expose }: { expose: (o: unknown) => void }) => {
      expose({ openCreate });
      return () => h('div', { class: 'stub-panel' }, 'scheduled-task-panel');
    },
  },
}));
vi.mock('../components/chat/GoalSchedulePanel.vue', () => ({
  default: { name: 'GoalSchedulePanelStub', render: () => h('div', { class: 'stub-panel' }, 'goal-schedule-panel') },
}));
vi.mock('../components/chat/GoalTrackPanel.vue', () => ({
  default: { name: 'GoalTrackPanelStub', render: () => h('div', { class: 'stub-panel' }, 'goal-track-panel') },
}));

import ScheduledTasks from './ScheduledTasks.vue';

let app: App | null = null;

beforeEach(() => {
  openCreate.mockClear();
  replace.mockClear();
});

async function mountPage(): Promise<HTMLElement> {
  const host = document.createElement('div');
  document.body.appendChild(host);
  app = createApp({ render: () => h(ScheduledTasks) });
  for (const [k, c] of Object.entries(Icons)) app.component(k, c as any);
  app.use(ElementPlus);
  app.use(createPinia());
  app.mount(host);
  await nextTick();
  await nextTick();
  return host;
}

describe('定时任务工作区 · 顶部单行收口', () => {
  it('标题、三类 tab 与新建按钮同处顶部一行，不再有独立大页头与 220px 空侧栏', async () => {
    const host = await mountPage();
    const head = host.querySelector('.scheduled-main-head');
    expect(head, '应有单行头部').toBeTruthy();
    expect(head!.querySelector('h1')?.textContent).toBe('定时任务');
    expect(head!.querySelector('.scheduled-nav')?.textContent).toContain('定时任务');
    expect(head!.querySelector('.scheduled-nav')?.textContent).toContain('目标计划');
    expect(head!.querySelector('.scheduled-nav')?.textContent).toContain('目标追踪');
    expect(head!.querySelector('.el-button')?.textContent).toContain('新建定时任务');
    expect(host.querySelector('.scheduled-page-head'), '不应再有独立的双层大页头').toBeNull();
    expect(head!.querySelector('.scheduled-nav button')?.getAttribute('title')).toBeNull();

    const css = readFileSync(resolve(__dirname, 'ScheduledTasks.vue'), 'utf8');
    expect(css).not.toContain('min(1180px');
    expect(css).not.toContain('grid-template-columns: 220px');
    app!.unmount();
  });

  it('三类 tab 切换各自面板', async () => {
    const host = await mountPage();
    const tabs = [...host.querySelectorAll('.scheduled-nav button')] as HTMLButtonElement[];
    expect(tabs.length).toBe(3);
    expect(host.querySelector('.stub-panel')?.textContent).toBe('scheduled-task-panel');

    tabs[1].click();
    await nextTick();
    expect(host.querySelector('.stub-panel')?.textContent).toBe('goal-schedule-panel');

    tabs[2].click();
    await nextTick();
    expect(host.querySelector('.stub-panel')?.textContent).toBe('goal-track-panel');

    tabs[0].click();
    await nextTick();
    const createBtn = [...host.querySelectorAll('.scheduled-main-head .el-button')]
      .find((b) => (b.textContent || '').includes('新建定时任务')) as HTMLButtonElement;
    createBtn.click();
    await nextTick();
    expect(openCreate).toHaveBeenCalledTimes(1);
    app!.unmount();
  });
});
