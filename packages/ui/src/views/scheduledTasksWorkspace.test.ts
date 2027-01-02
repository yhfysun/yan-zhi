import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

function read(relativePath: string): string {
  return readFileSync(resolve(__dirname, relativePath), 'utf8');
}

describe('scheduled task workspace navigation', () => {
  const router = read('../router/index.ts');
  const app = read('../App.vue');
  const sidebar = read('../components/chat/ChatSidebar.vue');
  const officeSidebar = read('../components/office/OfficeAiSidebar.vue');
  const page = read('./ScheduledTasks.vue');
  const topbar = read('../components/WebTopBar.vue');
  const contextSidebar = read('../components/chat/ChatContextSidebar.vue');

  it('opens scheduled tasks in a dedicated center workspace', () => {
    expect(router).toContain("path: '/scheduled-tasks'");
    expect(router).toContain("component: () => import('../views/ScheduledTasks.vue')");
    expect(officeSidebar, '办公 AI 侧栏应内嵌 ChatSidebar 作为任务导航容器').toContain('<ChatSidebar');
    expect(topbar, '定时任务入口在顶栏「更多」→ 工作台分组').toContain("label: '定时任务', icon: Timer, path: '/scheduled-tasks'");
    expect(contextSidebar, '定时任务入口在右侧栏工作台快捷').toContain("openRoute('/scheduled-tasks')");
    expect(app).toContain("'/scheduled-tasks', '/publish-queue'");
    expect(page).toContain('<ScheduledTaskDialog v-else ref="scheduledPanelRef" />');
    expect(page).toContain('<GoalSchedulePanel v-else-if="activeKind === \'goal\'" />');
    expect(page).toContain('<GoalTrackPanel v-if="activeKind === \'track\'" />');
  });

  it('does not render the scheduled task editor inside the task sidebar', () => {
    expect(sidebar).not.toContain("from './ScheduledTaskDialog.vue'");
    expect(sidebar).not.toContain("from './GoalSchedulePanel.vue'");
    expect(sidebar).not.toContain("v-else-if=\"sideTab === 'task'\"");
  });

  it('keeps scheduled and publish pages inside the office shell', () => {
    expect(router).toContain("path: '/publish-queue'");
    expect(officeSidebar, '办公 AI 侧栏应内嵌 ChatSidebar 作为任务导航容器').toContain('<ChatSidebar');
    expect(topbar, '发布中心入口在顶栏「更多」→ 工作台分组').toContain("label: '发布中心', icon: Promotion, path: '/publish-queue'");
    expect(contextSidebar, '发布中心在右侧栏面板内直接查看').toContain("quickView = 'publish-queue'");
    expect(sidebar).not.toContain("from './PublishQueueTab.vue'");
  });

  it('keeps one desktop sidebar toggle in the title bar', () => {
    expect(sidebar).toContain('class="sidebar-collapse-btn"');
    expect(sidebar).toContain('@click="collapseTaskSidebar"');
    expect(sidebar).toMatch(/function collapseTaskSidebar\(\): void \{[\s\S]{0,600}convCollapsed\.value = true/);
    expect(read('../components/WebTopBar.vue')).toContain('class="title-nav-item title-nav-item--icon workspace-sidebar-toggle"');
    expect(read('../components/office/OfficeAiSidebar.vue')).not.toContain('class="oai-collapse"');
    expect(read('../components/chat/ChatTopbar.vue')).not.toContain('class="chat-sidebar-toggle"');
    expect(read('../components/SideNav.vue')).toContain('class="nav-collapse-top"');
  });
});

describe('learning immersive overlay contract', () => {
  const learning = read('./LearningV2.vue');
  const styles = read('./learning-v2.css');

  it('teleports immersive lesson and studio layers to the document root', () => {
    expect(learning.match(/<Teleport to="body">/g)?.length || 0).toBeGreaterThanOrEqual(2);
    expect(styles).toMatch(/\.lv2-lesson\s*\{[^}]*position:\s*fixed;[^}]*inset:\s*0;/s);
    expect(styles).toMatch(/\.lv2-specialized-study\s*\{[^}]*position:\s*fixed;[^}]*inset:\s*0;/s);
    expect(styles).toMatch(/\.lv2-studio-immersive\s*\{[^}]*position:\s*fixed;[^}]*inset:\s*0;/s);
  });
});
