import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

function repo(rel: string): string {
  return readFileSync(resolve(__dirname, '../../../../', rel), 'utf8');
}

const OFFICE_AI_SIDEBAR = repo('packages/ui/src/components/office/OfficeAiSidebar.vue');
const OFFICE_WORKBENCH = repo('packages/ui/src/views/office/OfficeWorkbench.vue');
const TOPBAR = repo('packages/ui/src/components/WebTopBar.vue');
const CHAT_SIDEBAR = repo('packages/ui/src/components/chat/ChatSidebar.vue');

/** 入口回显守门（2026-12-30）：定时任务/宠物/发布/看板/审计不得只在路由表里活着。 */
describe('工作台功能入口回显', () => {
  it('办公 AI 侧栏不再隐藏 ChatSidebar 的标签栏', () => {
    expect(OFFICE_AI_SIDEBAR).toContain('<ChatSidebar');
    expect(OFFICE_AI_SIDEBAR).not.toContain(':show-tabs="false"');
    expect(OFFICE_AI_SIDEBAR).not.toMatch(/\.sidebar-tabs\)\s*\{\s*display:\s*none/);
    // 204~240px 窄侧栏下六个标签允许横向滚动，避免末尾入口被裁掉
    expect(OFFICE_AI_SIDEBAR).toContain('overflow-x: auto');
  });

  it('办公人工任务台侧栏同样保留标签栏', () => {
    expect(OFFICE_WORKBENCH).toContain('<ChatSidebar');
    expect(OFFICE_WORKBENCH).not.toContain(':show-tabs="false"');
  });

  it('ChatSidebar 标签栏包含定时任务等快捷入口', () => {
    expect(CHAT_SIDEBAR).toContain("openScheduledTasks");
    expect(CHAT_SIDEBAR).toContain("router.push('/scheduled-tasks')");
    expect(CHAT_SIDEBAR).toContain("router.push('/publish-queue')");
    expect(CHAT_SIDEBAR).toContain("router.push('/task-board')");
    expect(CHAT_SIDEBAR).toContain("router.push('/audit')");
  });

  it('顶栏「更多」提供定时任务/发布/看板/审计直达入口', () => {
    expect(TOPBAR).toContain("label: '工作台'");
    expect(TOPBAR).toContain("label: '定时任务', icon: Timer, path: '/scheduled-tasks'");
    expect(TOPBAR).toContain("label: '发布中心', icon: Promotion, path: '/publish-queue'");
    expect(TOPBAR).toContain("label: '任务看板', icon: Notebook, path: '/task-board'");
    expect(TOPBAR).toContain("label: '审计时间线', icon: CircleCheck, path: '/audit'");
  });

  it('顶栏「更多」提供宠物显隐开关与宠物设置直达，且开关有真实处理分支', () => {
    expect(TOPBAR).toContain("label: '宠物伴星'");
    expect(TOPBAR).toContain("key: 'pet-toggle'");
    expect(TOPBAR).toContain("path: '/settings?pane=pet'");
    expect(TOPBAR).toContain("HAS_PET_ASSETS");
    expect(TOPBAR).toContain("if (item.key === 'pet-toggle')");
    expect(TOPBAR).toContain('petStore.update({ enabled: next })');
    expect(TOPBAR).toContain('petApi.open()');
    expect(TOPBAR).toContain('petApi.close()');
  });
});
