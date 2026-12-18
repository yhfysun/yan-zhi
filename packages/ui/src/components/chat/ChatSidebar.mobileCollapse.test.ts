import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const SOURCE = readFileSync(resolve(__dirname, 'ChatSidebar.vue'), 'utf8');

describe('移动任务抽屉收起按钮', () => {
  it('按钮走统一处理函数，不再只改桌面折叠态', () => {
    expect(SOURCE).toContain('@click="collapseTaskSidebar"');
    expect(SOURCE).not.toContain('@click="convCollapsed = true"');
  });

  it('触屏外壳关闭 drawerOpen，桌面外壳仍切换 convCollapsed', () => {
    const start = SOURCE.indexOf('function collapseTaskSidebar');
    const block = SOURCE.slice(start, SOURCE.indexOf('\n}', start) + 2);
    expect(block).toContain('if (isTouchShell.value)');
    expect(block).toContain('drawerOpen.value = false');
    expect(block).toContain('convCollapsed.value = true');
  });

  it('平台移动样式提供至少 44px 触控区', () => {
    expect(SOURCE).toMatch(
      /:global\(\.platform-mobile\s+\.sidebar-collapse-btn\)\s*\{[\s\S]*?width:\s*44px;[\s\S]*?min-height:\s*44px;/,
    );
  });
});

describe('空间右键/动作菜单文案', () => {
  it('★ 菜单项与打开的对话框一致：「编辑空间」，不再是名不副实的「设置/更改任务模式」', () => {
    // 该项调 openSpaceEdit，对话框标题就是「编辑空间」（名称/目录/可见模式/描述/任务类型多项）
    expect(SOURCE).not.toContain('设置任务模式');
    expect(SOURCE).not.toContain('更改任务模式');
    // 桌面右键菜单 + 移动动作面板两处都改了
    const editLi = SOURCE.indexOf('openSpaceEdit(spaceMenuTarget.space)');
    expect(SOURCE.slice(editLi, editLi + 300)).toContain('编辑空间');
    const sheet = SOURCE.indexOf('const spaceSheetActions');
    expect(SOURCE.slice(sheet, sheet + 400)).toContain("label: '编辑空间'");
  });
});
