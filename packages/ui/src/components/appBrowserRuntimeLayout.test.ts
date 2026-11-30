// 应用级浏览器宿主回归：BrowserPanel 从右侧栏搬到 App 根层后，
// 父容器必须继续提供纵向 flex 高度，否则工具栏可见但网页视口高度归零。
// 同时锁住右栏打开时桌面左侧任务栏自动收起，避免窄 CSS 视口下两栏同时占位。

import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const REPO = resolve(__dirname, '../../../..');
const APP = readFileSync(resolve(REPO, 'packages/ui/src/App.vue'), 'utf8');
const USE_CHAT = readFileSync(resolve(REPO, 'packages/ui/src/composables/chat/useChat.ts'), 'utf8');

function cssRule(source: string, selector: string): string {
  const start = source.indexOf(selector);
  expect(start, `未找到样式规则：${selector}`).toBeGreaterThanOrEqual(0);
  const open = source.indexOf('{', start);
  const close = source.indexOf('}', open);
  expect(open, `样式规则缺少左花括号：${selector}`).toBeGreaterThanOrEqual(0);
  expect(close, `样式规则缺少右花括号：${selector}`).toBeGreaterThan(open);
  return source.slice(open + 1, close);
}

describe('应用级浏览器宿主布局', () => {
  it('根层宿主为 BrowserPanel 提供完整的纵向 flex 尺寸', () => {
    const host = cssRule(APP, '.app-browser-runtime {');
    expect(host).toMatch(/display:\s*flex/);
    expect(host).toMatch(/flex-direction:\s*column/);
    expect(host).toMatch(/min-width:\s*0/);
    expect(host).toMatch(/min-height:\s*0/);

    const shell = cssRule(APP, '.app-browser-runtime > .browser-shell {');
    expect(shell).toMatch(/flex:\s*1/);
    expect(shell).toMatch(/min-width:\s*0/);
    expect(shell).toMatch(/min-height:\s*0/);
  });

  it('桌面端右栏打开时自动收起任务栏与办公侧栏，不依赖 1199px 视口判断', () => {
    const at = USE_CHAT.indexOf('watch(() => store.rightPanelOpen');
    expect(at).toBeGreaterThanOrEqual(0);
    const body = USE_CHAT.slice(at, USE_CHAT.indexOf('const sideTab', at));
    expect(body).toContain('if (open && !isMobile.value)');
    expect(body).toContain('convCollapsed.value = true');
    expect(body).toContain("if (activeMode.value === 'office') officeAiSidebarCollapsed.value = true");
    expect(body).not.toContain('window.innerWidth > 1199');
  });
});
