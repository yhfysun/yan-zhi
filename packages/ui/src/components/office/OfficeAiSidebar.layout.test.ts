import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const SOURCE = readFileSync(resolve(__dirname, 'OfficeAiSidebar.vue'), 'utf8');
const CSS = SOURCE.slice(SOURCE.indexOf('<style scoped>'));
const CHAT_CSS = readFileSync(resolve(__dirname, '../../views/chat.css'), 'utf8');

describe('OfficeAiSidebar 高度分配', () => {
  it('不显示重复的办公 AI / 当前智能体头部状态块', () => {
    expect(SOURCE).not.toContain('oai-head');
    expect(SOURCE).not.toContain('办公 ·');
  });

  it('顶部不再显示六个低价值快捷入口', () => {
    expect(SOURCE).not.toContain('class="oai-nav"');
    expect(SOURCE).not.toContain('<span>对话</span>');
    expect(SOURCE).not.toContain('<span>定时任务</span>');
    expect(SOURCE).not.toContain('<span>剪贴板</span>');
    expect(SOURCE).not.toContain('<span>宠物</span>');
    expect(SOURCE).not.toContain('<span>记忆</span>');
    expect(SOURCE).not.toContain('<span>发布</span>');
  });

  it('最近任务支持上下拖拽调整高度并持久化', () => {
    expect(SOURCE).toContain('recentHeight');
    expect(SOURCE).toContain('oai-recent-resize');
    expect(SOURCE).toContain('startRecentResize');
    expect(SOURCE).toContain('resizeRecentWithKeyboard');
    expect(SOURCE).toContain('yz.office.ai.recent-height');
    expect(SOURCE).not.toContain('recentTasks.slice(0, 6)');
    expect(CSS).toMatch(/\.oai-recent\s*\{[\s\S]*?flex:\s*none;/);
    expect(CSS).toMatch(/\.oai-recent-resize\s*\{[\s\S]*?cursor:\s*row-resize;/);
  });

  it('最近任务默认只展示 20 条，并提供每次 20 条的加载更多', () => {
    expect(SOURCE).toContain('const RECENT_TASK_PAGE_SIZE = 20');
    expect(SOURCE).toContain('visibleRecentTasks');
    expect(SOURCE).toContain('remainingRecentTasks');
    expect(SOURCE).toContain('加载更多');
    expect(SOURCE).not.toContain('v-for="task in recentTasks"');
  });

  it('任务树占满最近任务之后的剩余高度', () => {
    expect(SOURCE).toContain('<div class="oai-directory">');
    expect(CSS).toMatch(/\.oai-directory\s*\{[\s\S]*?flex:\s*1 1 0;[\s\S]*?min-height:\s*0;/);
    expect(CSS).toMatch(/\.oai-directory :deep\(\.conv-list\)\s*\{[\s\S]*?height:\s*100%;/);
    expect(CSS).toMatch(/\.oai-directory :deep\(\.conv-tree\)\s*\{[\s\S]*?min-height:\s*0;/);
  });

  it('当前任务显示蓝点，运行任务显示旋转圆环', () => {
    expect(SOURCE).toContain('oai-current-dot');
    expect(SOURCE).toContain('oai-running-ring');
    expect(SOURCE).toContain('isTaskRunning(task.id)');
    expect(SOURCE).toContain('aria-label="最近任务"');
    expect(CSS).toMatch(/\.oai-current-dot\s*\{[\s\S]*?animation:\s*oai-current-pulse/);
    expect(CSS).toMatch(/\.oai-running-ring\s*\{[\s\S]*?animation:\s*oai-running-spin/);
  });

  it('最近任务与任务树的标题、分组头和计数共用同一字号 token', () => {
    expect(CSS).toMatch(/\.oai-recent-title\s*\{[\s\S]*?font-size:\s*var\(--font-size-base\);/);
    expect(CHAT_CSS).toMatch(/\.conv-item \.conv-title\s*\{[\s\S]*?font-size:\s*var\(--font-size-base\);/);
    expect(CSS).toMatch(/\.oai-recent > header\s*\{[\s\S]*?font-size:\s*var\(--font-size-sm\);/);
    expect(CHAT_CSS).toMatch(/\.tree-node-label\s*\{[\s\S]*?font-size:\s*var\(--font-size-sm\);/);
    expect(CSS).toMatch(/\.oai-recent > header small\s*\{[\s\S]*?font-size:\s*var\(--font-size-xs\);/);
    expect(CHAT_CSS).toMatch(/\.tree-count\s*\{[\s\S]*?font-size:\s*var\(--font-size-xs\);/);
  });
});
