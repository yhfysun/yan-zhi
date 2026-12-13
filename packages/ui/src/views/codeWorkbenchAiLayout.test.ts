import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const WORKBENCH = readFileSync(resolve(__dirname, 'CodeWorkbench.vue'), 'utf8');

function aiTemplate(): string {
  const start = WORKBENCH.indexOf('<template v-if="lead === \'ai\'">');
  const end = WORKBENCH.indexOf('<template v-else>', start);
  expect(start).toBeGreaterThan(-1);
  expect(end).toBeGreaterThan(start);
  return WORKBENCH.slice(start, end);
}

describe('CodeWorkbench AI 主导布局', () => {
  it('中栏是智能体会话，右栏才是代码编辑器', () => {
    const tpl = aiTemplate();
    const chat = tpl.indexOf('<section class="cp-ai-main">');
    const editor = tpl.indexOf('<section class="cp-ai-editor-pane"');
    expect(chat).toBeGreaterThan(-1);
    expect(editor).toBeGreaterThan(chat);
  });

  it('编辑器分隔条按右侧面板方向拖拽', () => {
    expect(WORKBENCH).toMatch(/aiEditorR\.startDrag\(event,\s*'right'\)/);
    expect(WORKBENCH).not.toMatch(/aiEditorR\.startDrag\(event,\s*'left'\)/);
  });

  it('分隔条单击可收起/展开编辑器，拖拽不误触发', () => {
    const tpl = aiTemplate();
    expect(tpl).toMatch(/class="rs-handle ai-editor-handle"/);
    expect(tpl).toMatch(/@mousedown="onEditorHandleDown"/);
    expect(tpl).toMatch(/@click="onEditorHandleClick"/);
    // 位移阈值区分单击与拖拽
    expect(WORKBENCH).toMatch(/Math\.abs\(event\.clientX - editorHandleDownX\)\s*>=\s*4/);
    expect(WORKBENCH).toMatch(/editorOpen\.value\s*=\s*!editorOpen\.value/);
  });

  it('编辑器边框在左侧，收起后不残留分隔线', () => {
    expect(WORKBENCH).toMatch(/\.cp-ai-editor-pane\s*\{[^}]*border-left:/s);
    expect(WORKBENCH).toMatch(/\.cp-ai-editor-pane:not\(\.open\)\s*\{[^}]*border-left:\s*none/s);
    expect(WORKBENCH).not.toMatch(/\.cp-ai-editor-pane\s*\{[^}]*border-right:/s);
  });

  it('注释口径与实际顺序一致：AI 模式会话居中、编辑器在右', () => {
    expect(WORKBENCH).toContain('AI 模式  ：左项目/文件/会话 │ 中智能体会话 │ 右代码编辑器');
  });
});
