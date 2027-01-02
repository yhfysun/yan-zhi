import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

function read(relativePath: string): string {
  return readFileSync(resolve(__dirname, relativePath), 'utf8');
}

describe('任务看板（议题层）接线', () => {
  const router = read('../router/index.ts');
  const sidebar = read('../components/chat/ChatSidebar.vue');
  const app = read('../App.vue');
  const topbar = read('../components/WebTopBar.vue');
  const store = read('../stores/taskBoard.ts');
  const view = read('./TaskBoard.vue');

  it('有独立路由与页面', () => {
    expect(router).toContain("path: '/task-board'");
    expect(router).toContain("component: () => import('../views/TaskBoard.vue')");
  });

  it('入口收敛在顶栏「更多」而非重复塞进任务侧栏', () => {
    expect(topbar).toContain("path: '/task-board'");
    expect(sidebar).not.toContain("router.push('/task-board')");
  });

  it('作为独立整页路由登记，只在手机壳按标题页处理', () => {
    expect(app).toContain("'/task-board'");
    // 顶栏保留任务看板入口（v2 壳还原横排导航）
    expect(topbar).toContain("path: '/task-board'");
  });

  it('store 带乐观锁版本参数并把冲突错误透传给页面', () => {
    expect(store).toContain('version?: number');
    expect(store).toContain("throw new Error((result as { error?: string }).error || '看板请求失败')");
    expect(store).toContain('/task-board/stream');
  });

  it('页面提供验收闸门与在新对话打开', () => {
    expect(view).toContain('验收通过');
    expect(view).toContain('在新对话打开');
    expect(view).toContain('in_review');
  });
});
